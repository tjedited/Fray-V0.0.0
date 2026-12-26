#!/usr/bin/env python3
"""Normalize Doxygen XML, TypeDoc JSON and existing protocol parser output into portal data."""
import argparse, copy, json, re, hashlib, subprocess, xml.etree.ElementTree as ET
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
KINDS = {1:'Project',2:'Module',4:'Namespace',8:'Enum',16:'Enum member',32:'Variable',64:'Function',128:'Class',256:'Interface',512:'Constructor',1024:'Property',2048:'Method',4096:'Call signature',8192:'Index signature',16384:'Constructor signature',32768:'Parameter',65536:'Type literal',131072:'Type parameter',262144:'Accessor',524288:'Get signature',1048576:'Set signature',2097152:'Type alias',4194304:'Reference',8388608:'Document'}
CPP_STANDARD_TYPES = {
    'size_t':'Unsigned integer type returned by sizeof, used for object sizes.',
    'bool':'Boolean type with the values true and false.',
    'char':'Character type occupying one byte.',
    'void':'The absence of a value or return type.',
    'uint64_t':'An unsigned integer type exactly 64 bits wide.',
    'std::uint32_t':'An unsigned integer type exactly 32 bits wide.',
    'std::string':'A standard string of char elements.',
    'std::vector':'A dynamically sized sequence container.',
    'std::shared_ptr':'A smart pointer that shares ownership of an object.',
}
CPP_MESSAGE_PROTO_TYPES = {'Header','ProcessKind','PayloadType','MessageType','MessageCategory'}
CPP_TYPE_PATTERN = re.compile(r'(?<![\w:])(?:'+'|'.join(re.escape(x) for x in sorted(CPP_STANDARD_TYPES.keys() | CPP_MESSAGE_PROTO_TYPES,key=len,reverse=True))+r')(?![\w:])')
TS_INTRINSIC_TYPES = {
    'string':'string: a sequence of UTF-16 code units.',
    'number':'number: a JavaScript numeric value.',
    'unknown':'unknown: a value whose type must be narrowed before use.',
    'undefined':'undefined: the undefined value.',
    'void':'void: no usable return value.',
}
PROTO_TYPES = {
    'double':'A 64-bit floating-point number.',
    'float':'A 32-bit floating-point number.',
    'int32':'A signed 32-bit integer encoded as a varint.',
    'int64':'A signed 64-bit integer encoded as a varint.',
    'uint32':'An unsigned 32-bit integer encoded as a varint.',
    'uint64':'An unsigned 64-bit integer encoded as a varint.',
    'sint32':'A signed 32-bit integer encoded using ZigZag and a varint.',
    'sint64':'A signed 64-bit integer encoded using ZigZag and a varint.',
    'fixed32':'An unsigned 32-bit integer encoded in four bytes.',
    'fixed64':'An unsigned 64-bit integer encoded in eight bytes.',
    'sfixed32':'A signed 32-bit integer encoded in four bytes.',
    'sfixed64':'A signed 64-bit integer encoded in eight bytes.',
    'bool':'A boolean value: true or false.',
    'string':'A UTF-8 encoded string.',
    'bytes':'An arbitrary sequence of bytes.',
    'enum':'An enumeration whose named values have numeric identifiers.',
    'repeated':'A field containing zero or more values in order.',
    'optional':'A field with explicit presence, even when its value is the default.',
    'oneof':'A group in which at most one field is set at a time.',
}

def text(el):
    if el is None: return ''
    return ' '.join(''.join(el.itertext()).split())
def description(el):
    if el is None: return ''
    return '\n\n'.join(filter(None,(text(p) for p in el.findall('para')))) or text(el)
def description_parts(el, known_ids):
    """Preserve resolvable Doxygen references in a normalized description."""
    if el is None: return []
    paragraphs=el.findall('para') or [el]
    parts=[]
    def append(value, target=None):
        if not value: return
        if parts and parts[-1].get('target')==target:
            parts[-1]['text']+=value
        else:
            item={'text':value}
            if target: item['target']=target
            parts.append(item)
    def chunks(node, target=None):
        if node.tag=='ref' and node.get('refid') and node.get('kindref') in ('compound','member'):
            candidate=stable('cpp' if node.get('kindref')=='compound' else 'cpp-member',node.get('refid'))
            target=candidate if candidate in known_ids else None
        if node.text: yield node.text,target
        for child in node:
            yield from chunks(child,target)
            if child.tail: yield child.tail,target
    for paragraph in paragraphs:
        if not text(paragraph): continue
        if parts: append('\n\n')
        started=False; pending=False; previous=None
        for value,target in chunks(paragraph):
            for char in value:
                if char.isspace():
                    pending=True
                else:
                    if pending and started: append(' ',target if target==previous else None)
                    append(char,target)
                    started=True; pending=False; previous=target
    if ''.join(part['text'] for part in parts)!=description(el):
        raise ValueError('Doxygen description text changed while preserving references')
    return parts if any(part.get('target') for part in parts) else []
def description_auto_parts(value, existing, docs):
    """Link unique symbol and file names in plain description fragments."""
    targets={}
    for doc in docs:
        targets.setdefault(doc.get('title',''),[]).append(doc['id'])
    source=existing or ([{'text':value}] if value else [])
    pattern=re.compile(
        r'\bfray::[A-Za-z_]\w*(?:::[A-Za-z_]\w*)*\b'
        r'|\b(?:[A-Za-z0-9_.-]+/)*[A-Za-z0-9_.-]+\.(?:hpp|cpp|ts|tsx|js)\b'
    )
    result=[]
    for part in source:
        if part.get('target') or not part.get('text'):
            result.append(part)
            continue
        text=part['text']; cursor=0
        for match in pattern.finditer(text):
            name=match.group()
            title=Path(name).name if '/' in name else name
            ids=targets.get(title,[])
            if len(ids)!=1: continue
            if match.start()>cursor: result.append({'text':text[cursor:match.start()]})
            result.append({'text':name,'target':ids[0]}); cursor=match.end()
        if cursor<len(text): result.append({'text':text[cursor:]})
    return result if any(part.get('target') for part in result) else []
def stable(prefix, value):
    return prefix+'-'+hashlib.sha256(value.encode()).hexdigest()[:20]
def proto_type_parts(value, declarations):
    """Resolve field types and modifiers without changing their displayed text.

    Linked fragments let readers inspect types without leaving a field, while unknown
    names remain plain text. The fragments act like annotated labels; Portal.proto
    attaches them to each generated protocol row.
    """
    parts=[]; cursor=0
    for match in re.finditer(r'\b[A-Za-z_]\w*\b',value):
        name=match.group()
        target=stable('proto',name) if name in declarations else None
        definition=PROTO_TYPES.get(name)
        if not target and not definition: continue
        if match.start()>cursor: parts.append({'text':value[cursor:match.start()]})
        part={'text':name}
        if target: part['target']=target
        else: part['definition']=definition
        parts.append(part); cursor=match.end()
    if cursor<len(value): parts.append({'text':value[cursor:]})
    return parts if any(part.get('target') or part.get('definition') for part in parts) else []
def cpp_type_parts(element, known_ids, message_proto=False):
    """Keep resolved type references and known standard types within a C++ type."""
    value=text(element)
    if not value: return []
    parts=description_parts(element,known_ids) or [{'text':value}]
    result=[]
    for part in parts:
        if part.get('target'):
            result.append(part)
            continue
        plain=part['text']; cursor=0
        for match in CPP_TYPE_PATTERN.finditer(plain):
            name=match.group(); target=stable('proto',name) if message_proto and name in CPP_MESSAGE_PROTO_TYPES else None
            definition=CPP_STANDARD_TYPES.get(name)
            if not definition and target not in known_ids: continue
            if match.start()>cursor: result.append({'text':plain[cursor:match.start()]})
            item={'text':name}
            if definition: item['definition']=definition
            if target and target in known_ids: item['target']=target
            result.append(item); cursor=match.end()
        if cursor<len(plain): result.append({'text':plain[cursor:]})
    return result if any(p.get('target') or p.get('definition') for p in result) else []
def cpp_signature_parts(signature, definition, return_parts, parameters):
    """Map resolved return and parameter types onto their exact signature positions."""
    spans=[]
    def collect(offset, parts):
        for part in parts:
            end=offset+len(part['text'])
            if part.get('target') or part.get('definition'): spans.append((offset,end,part))
            offset=end
    return_type=''.join(p['text'] for p in return_parts)
    position=definition.find(return_type) if return_type else -1
    if position>=0: collect(position,return_parts)
    cursor=len(definition)+1
    for parameter in parameters:
        typ=parameter['type']; position=signature.find(typ,cursor) if typ else -1
        if position<0: continue
        collect(position,parameter.get('typeParts',[]))
        cursor=position+len(typ)
    result=[]; cursor=0
    for start,end,part in sorted(spans,key=lambda span:span[0]):
        if start<cursor: continue
        if start>cursor: result.append({'text':signature[cursor:start]})
        result.append(part); cursor=end
    if cursor<len(signature): result.append({'text':signature[cursor:]})
    return result if spans else []
def section(title, body='', **extra): return dict(title=title,body=body,**extra)
def reference_guide(path, docs):
    """Resolve named reference links in a narrative into generated page IDs."""
    titles={}
    for doc in docs:
        titles.setdefault(doc['title'],[]).append(doc['id'])
    def resolve(match):
        label,name=match.groups()
        targets=titles.get(name,[])
        if len(targets)!=1: raise ValueError(f'Expected one reference for {name}, found {len(targets)}')
        return f'[{label}](#{targets[0]})'
    source=re.sub(r'\[([^\]]+)\]\(ref:([^)]+)\)',resolve,path.read_text())
    chunks=re.split(r'^##\s+(.+?)\s*$',source,flags=re.M)
    sections=[section(title.strip(),body.strip(),format='markdown') for title,body in zip(chunks[1::2],chunks[2::2]) if body.strip()]
    if not sections: raise ValueError(f'No narrative sections in {path}')
    return sections
def reference_target(name, docs, origin):
    title,separator,signature=name.partition('|')
    targets=[
        doc['id'] for doc in docs
        if doc['title']==title and (not separator or doc.get('signature')==signature)
    ]
    if len(targets)!=1:
        raise ValueError(f'{origin}: expected one reference for {name}, found {len(targets)}')
    return targets[0]
def reference_link_matches(value):
    """Find ref links while allowing signatures with nested parentheses."""
    opener=re.compile(r'\[([^\]]+)\]\(ref:')
    cursor=0
    while match:=opener.search(value,cursor):
        depth=1; end=match.end()
        while end<len(value) and depth:
            if value[end]=='(': depth+=1
            elif value[end]==')': depth-=1
            end+=1
        if depth: raise ValueError('Unclosed reference link')
        yield match.start(),end,match.group(1),value[match.end():end-1]
        cursor=end
def resolve_reference_links(value, docs, origin):
    """Resolve authored [label](ref:title) links to generated reference IDs."""
    result=[]; cursor=0
    for start,end,label,name in reference_link_matches(value):
        if start>cursor: result.append(value[cursor:start])
        result.append(f'[{label}](#{reference_target(name,docs,origin)})')
        cursor=end
    return ''.join(result)+value[cursor:]
def description_reference_parts(value, docs, origin):
    """Convert authored reference links in descriptions into portal link parts."""
    parts=[]; cursor=0
    for start,end,label,name in reference_link_matches(value):
        target=reference_target(name,docs,origin)
        if start>cursor: parts.append({'text':value[cursor:start]})
        parts.append({'text':label,'target':target})
        cursor=end
    if cursor<len(value): parts.append({'text':value[cursor:]})
    return parts if any(part.get('target') for part in parts) else []
def cpp_detail_sections(detail, parameter_names):
    """Separate parameter documentation, return values, and additional Doxygen details."""
    if detail is None: return []
    detail=copy.deepcopy(detail)
    returns=[]
    def remove(parent, child):
        children=list(parent); index=children.index(child)
        if child.tail:
            if index: children[index-1].tail=(children[index-1].tail or '')+child.tail
            else: parent.text=(parent.text or '')+child.tail
        parent.remove(child)
    for parent in detail.iter():
        for child in list(parent):
            if child.tag=='parameterlist' and child.get('kind')=='param':
                for item in list(child):
                    if item.tag!='parameteritem': continue
                    names={text(n) for n in item.findall('parameternamelist/parametername')}
                    if names and names.issubset(parameter_names): remove(child,item)
                if not child.findall('parameteritem'): remove(parent,child)
            elif child.tag=='simplesect' and child.get('kind')=='return':
                result=description(child)
                if result: returns.append(result)
                remove(parent,child)
    sections=[]
    body=description(detail)
    if body: sections.append(section('Details',body))
    if returns: sections.append(section('Return value','\n\n'.join(returns)))
    return sections
def cpp_brief(brief, detail, sections):
    """Use a standalone prose detail as the description when no brief exists."""
    if description(brief) or detail is None: return brief
    paragraphs=detail.findall('para')
    inline={'para','ref','computeroutput','bold','emphasis','ulink'}
    if len(paragraphs)!=1 or any(el.tag not in inline for el in paragraphs[0].iter()): return brief
    for item in sections:
        if item['title']=='Details' and item['body']==description(detail) and item['body']:
            sections.remove(item)
            return detail
    return brief
def apply_cpp_reference_docs(docs, reference_directory):
    """Overlay separately authored C++ documentation on matching source references."""
    references={}
    for path in sorted(reference_directory.rglob('*.json')):
        source=path.relative_to(reference_directory).as_posix()[:-5]
        if not source.startswith('Engine/'):
            raise ValueError(f'{path}: C++ reference files must be under Engine/')
        try:
            data=json.loads(path.read_text(encoding='utf-8'))
        except json.JSONDecodeError as error:
            raise ValueError(f'{path}: invalid JSON: {error}') from error
        if not isinstance(data,dict) or set(data)!={'symbols'} or not isinstance(data['symbols'],list):
            raise ValueError(f'{path}: expected an object containing only a symbols array')
        for entry in data['symbols']:
            if not isinstance(entry,dict):
                raise ValueError(f'{path}: each symbol must be an object')
            allowed={'symbol','kind','signature','description','sections','parameters'}
            if set(entry)-allowed or not {'symbol','kind'}.issubset(entry):
                raise ValueError(f'{path}: each symbol needs symbol and kind, with only supported fields')
            if (
                not isinstance(entry['symbol'],str) or not entry['symbol'] or
                not isinstance(entry['kind'],str) or not entry['kind']
            ):
                raise ValueError(f'{path}: symbol and kind must be non-empty strings')
            if 'signature' in entry and (not isinstance(entry['signature'],str) or not entry['signature']):
                raise ValueError(f'{path}: signature must be a non-empty string')
            if not any(key in entry for key in ('description','sections','parameters')):
                raise ValueError(f'{path}: {entry["symbol"]} has no documentation fields')
            if 'description' in entry and (not isinstance(entry['description'],str) or not entry['description']):
                raise ValueError(f'{path}: description must be a non-empty string')
            if 'sections' in entry:
                if not isinstance(entry['sections'],list):
                    raise ValueError(f'{path}: sections must be an array')
                for item in entry['sections']:
                    fields={'title','body','code','language','format'}
                    if (not isinstance(item,dict) or set(item)-fields or
                            not {'title','body'}.issubset(item) or
                            not isinstance(item['title'],str) or not item['title'] or
                            not isinstance(item['body'],str)):
                        raise ValueError(f'{path}: each section needs a title and body')
                    if any(
                        not isinstance(item[key],str) for key in ('code','language') if key in item
                    ):
                        raise ValueError(f'{path}: section code and language must be strings')
                    if item.get('format') not in (None,'markdown'):
                        raise ValueError(f'{path}: section format must be markdown when specified')
            if 'parameters' in entry:
                if not isinstance(entry['parameters'],list):
                    raise ValueError(f'{path}: parameters must be an array')
                names=set()
                for parameter in entry['parameters']:
                    if (
                        not isinstance(parameter,dict) or set(parameter)!={'name','detail'} or
                        not isinstance(parameter['name'],str) or not parameter['name'] or
                        not isinstance(parameter['detail'],str) or parameter['name'] in names
                    ):
                        raise ValueError(f'{path}: each parameter needs a unique name and detail')
                    names.add(parameter['name'])
            references.setdefault(source,[]).append((path,entry))

    claimed=set(); descriptions=[]; markdown_sections=[]
    for source,entries in references.items():
        for path,entry in entries:
            candidates=[
                doc for doc in docs
                if re.sub(r':\d+$','',doc.get('source',''))==source
                and doc.get('kind','').removeprefix('C++ · ')==entry['kind']
                and doc.get('title')==entry['symbol']
            ]
            if 'signature' in entry:
                candidates=[doc for doc in candidates if doc.get('signature')==entry['signature']]
            if len(candidates)!=1:
                reason='no matching C++ reference' if not candidates else 'ambiguous C++ reference; specify its signature'
                raise ValueError(f'{path}: {entry["symbol"]}: {reason}')
            doc=candidates[0]
            if doc['id'] in claimed:
                raise ValueError(f'{path}: {entry["symbol"]} has more than one external documentation entry')
            claimed.add(doc['id'])
            if 'description' in entry:
                doc['description']=entry['description']
                doc.pop('descriptionParts',None)
                descriptions.append((doc,entry['description'],path))
            if 'sections' in entry:
                doc['sections']=entry['sections']
                markdown_sections.extend(
                    (item,path) for item in doc['sections'] if item.get('format')=='markdown')
            if 'parameters' in entry:
                parameters={parameter['name']:parameter for parameter in doc.get('parameters') or []}
                for override in entry['parameters']:
                    if override['name'] not in parameters:
                        raise ValueError(f'{path}: {entry["symbol"]} has no parameter {override["name"]}')
                    parameters[override['name']]['detail']=override['detail']
    for doc,description,path in descriptions:
        parts=description_reference_parts(description,docs,path)
        if parts:
            doc['descriptionParts']=parts
            doc['description']=''.join(part['text'] for part in parts)
    for item,path in markdown_sections:
        item['body']=resolve_reference_links(item['body'],docs,path)

def part(comment, key='summary'):
    return ''.join(x.get('text','') for x in (comment or {}).get(key,[]) if isinstance(x,dict)).strip()
def ts_description_parts(comment, targets):
    """Preserve resolvable TypeDoc inline links without changing description text."""
    pieces=[]
    for item in (comment or {}).get('summary',[]):
        if not isinstance(item,dict) or not item.get('text'): continue
        piece={'text':item['text']}
        if item.get('kind')=='inline-tag' and item.get('tag') in ('@link','@linkcode','@linkplain'):
            target=item.get('target')
            if isinstance(target,int) and target in targets: piece['target']=targets[target]
        pieces.append(piece)
    if not pieces: return []
    while pieces:
        pieces[0]['text']=pieces[0]['text'].lstrip()
        if pieces[0]['text']: break
        pieces.pop(0)
    while pieces:
        pieces[-1]['text']=pieces[-1]['text'].rstrip()
        if pieces[-1]['text']: break
        pieces.pop()
    if ''.join(piece['text'] for piece in pieces)!=part(comment):
        raise ValueError('TypeDoc description text changed while preserving references')
    return pieces if any(piece.get('target') for piece in pieces) else []
def tags(comment, tag):
    return [part(x,'content') for x in (comment or {}).get('blockTags',[]) if x.get('tag')==tag]
def ts_type(t):
    if not t: return ''
    k=t.get('type'); name=t.get('name','')
    if k in ('intrinsic','unknown','typeParameter'): return name
    if k=='reference':
        args=t.get('typeArguments',[]); return name+('<'+', '.join(map(ts_type,args))+'>' if args else '')
    if k=='literal': return json.dumps(t.get('value'),ensure_ascii=False)
    if k=='array': return '('+ts_type(t.get('elementType'))+')[]'
    if k in ('union','intersection'): return (' | ' if k=='union' else ' & ').join(map(ts_type,t.get('types',[])))
    if k=='tuple': return '['+', '.join(map(ts_type,t.get('elements',[])))+']'
    if k=='namedTupleMember': return name+('?' if t.get('isOptional') else '')+': '+ts_type(t.get('element'))
    if k=='query': return 'typeof '+ts_type(t.get('queryType'))
    if k=='typeOperator': return t.get('operator','')+' '+ts_type(t.get('target'))
    if k=='indexedAccess': return ts_type(t.get('objectType'))+'['+ts_type(t.get('indexType'))+']'
    if k=='conditional': return f"{ts_type(t.get('checkType'))} extends {ts_type(t.get('extendsType'))} ? {ts_type(t.get('trueType'))} : {ts_type(t.get('falseType'))}"
    if k=='reflection':
        d=t.get('declaration',{}); sigs=d.get('signatures',[])
        if sigs: return ' | '.join('('+', '.join(ts_param(p) for p in s.get('parameters',[]))+') => '+ts_type(s.get('type')) for s in sigs)
        return '{ '+'; '.join(c.get('name','')+': '+ts_type(c.get('type')) for c in d.get('children',[]))+' }'
    if k=='optional': return ts_type(t.get('elementType'))+'?'
    if k=='rest': return '...'+ts_type(t.get('elementType'))
    return name or '['+str(k or 'unknown')+'; see original reference]'
def ts_param(p):
    flags=p.get('flags',{}); return ('...' if flags.get('isRest') else '')+p.get('name','')+('?' if flags.get('isOptional') else '')+': '+(ts_type(p.get('type')) or 'unknown')

def ts_type_parts(typ, targets, definitions):
    """Resolve TypeDoc type identities while retaining the exact displayed type."""
    value=ts_type(typ)
    if not value: return []
    spans=[]
    def collect(node, offset):
        if not node: return
        kind=node.get('type'); name=node.get('name','')
        target=targets.get(node.get('target')) if isinstance(node.get('target'),int) else None
        external=node.get('target') if isinstance(node.get('target'),dict) else None
        declaration=definitions.get(json.dumps(external,separators=(',',':'),ensure_ascii=False)) if external else None
        definition=TS_INTRINSIC_TYPES.get(name) if kind=='intrinsic' else None
        if name and (target or definition or declaration) and kind in ('reference','intrinsic'):
            piece={'text':name}
            if target: piece['target']=target
            if definition: piece['definition']=definition
            if declaration: piece['declaration']=declaration
            spans.append((offset,offset+len(name),piece))
        children=[]
        if kind=='reference': children=node.get('typeArguments',[])
        elif kind=='array': children=[node.get('elementType')]
        elif kind in ('union','intersection'): children=node.get('types',[])
        elif kind=='tuple': children=node.get('elements',[])
        elif kind=='indexedAccess': children=[node.get('objectType'),node.get('indexType')]
        elif kind in ('optional','rest'): children=[node.get('elementType')]
        else: return
        rendered=ts_type(node); cursor=len(name) if kind=='reference' else 0
        for child in children:
            child_text=ts_type(child)
            position=rendered.find(child_text,cursor) if child_text else -1
            if position<0: continue
            collect(child,offset+position)
            cursor=position+len(child_text)
    collect(typ,0)
    result=[]; cursor=0
    for start,end,piece in sorted(spans,key=lambda span:span[0]):
        if start>cursor: result.append({'text':value[cursor:start]})
        result.append(piece); cursor=end
    if cursor<len(value): result.append({'text':value[cursor:]})
    return result if spans else []

def ts_signature_parts(signature, parameters, return_parts):
    """Place resolved parameter and return types into a TypeScript signature."""
    spans=[]; cursor=signature.find('(')+1
    for parameter in parameters:
        typ=parameter['type']; position=signature.find(': '+typ,cursor)+2 if typ and ': '+typ in signature[cursor:] else -1
        if position<0: continue
        offset=position
        for piece in parameter.get('typeParts',[]):
            end=offset+len(piece['text'])
            if piece.get('target') or piece.get('definition') or piece.get('declaration'): spans.append((offset,end,piece))
            offset=end
        cursor=position+len(typ)
    return_type=''.join(piece['text'] for piece in return_parts)
    position=signature.find(': '+return_type,cursor)+2 if return_type and ': '+return_type in signature[cursor:] else -1
    if position>=0:
        for piece in return_parts:
            end=position+len(piece['text'])
            if piece.get('target') or piece.get('definition') or piece.get('declaration'): spans.append((position,end,piece))
            position=end
    result=[]; cursor=0
    for start,end,piece in sorted(spans,key=lambda span:span[0]):
        if start>cursor: result.append({'text':signature[cursor:start]})
        result.append(piece); cursor=end
    if cursor<len(signature): result.append({'text':signature[cursor:]})
    return result if spans else []

class Portal:
    def __init__(self): self.docs=[]; self.by_id={}; self.cpp_type_sources=[]
    def add(self,id,title,category='Reference',icon='code',desc='',parent=None,**kw):
        if id in self.by_id: return self.by_id[id]
        d=dict(id=id,title=title,category=category,icon=icon,description=desc or 'No description supplied in the source.',sections=kw.pop('sections',[]),**kw)
        if parent: d['parent']=parent; self.by_id[parent].setdefault('links',[]).append(id)
        self.docs.append(d); self.by_id[id]=d; return d
    def guide(self, id,title,icon,desc,**kw): return self.add(id,title,'Getting started',icon,desc,**kw)
    def group(self,id,title,icon,desc,**kw): return self.add(id,title,icon=icon,desc=desc,**kw)
    def cpp(self, directory):
        """Extract C++ compounds and link declarations to their owning types and files."""
        index=ET.parse(directory/'index.xml').getroot(); count=0
        # Doxygen repeats functions in namespace/file compounds; deduplicate by member id.
        compounds=[]
        for c in index.findall('compound'):
            ref=c.get('refid'); file=directory/(ref+'.xml')
            if not file.is_file(): raise ValueError(f'Missing XML compound {file}')
            el=ET.parse(file).getroot().find('compounddef')
            if el is not None: compounds.append(el)
        compounds.sort(key=lambda c: (c.get('kind') in ('file','dir'),text(c.find('compoundname'))))
        compound_ids={}; file_ids={}; descriptions={}; declaration_files={}
        for c in compounds:
            kind=c.get('kind','compound'); ref=c.get('id',''); name=text(c.find('compoundname'))
            if kind=='dir': continue
            id=stable('cpp',ref); compound_ids[ref]=id
            loc=c.find('location'); source=loc.get('file','') if loc is not None else ''
            if kind=='file' and source: file_ids[source]=id
            secs=[]; details=description(c.find('detaileddescription'))
            if details: secs.append(section('Details',details))
            brief=cpp_brief(c.find('briefdescription'),c.find('detaileddescription'),secs)
            self.add(id,name,parent='engine',kind='C++ · '+kind,desc=description(brief),source=source,sections=secs,legacy='cpp/'+ref+'.html',language='cpp'); count+=1
            descriptions[id]=brief
        for c in compounds:
            parent=compound_ids.get(c.get('id',''))
            if not parent: continue
            for m in c.findall('sectiondef/memberdef'):
                ref=m.get('id',''); id=stable('cpp-member',ref); kind=m.get('kind','member'); name=text(m.find('qualifiedname')) or text(m.find('name'))
                loc=m.find('location')
                if kind in ('function','typedef') and loc is not None:
                    declaration_files.setdefault(id,set()).update(filter(None,(loc.get('file'),loc.get('declfile'),loc.get('bodyfile'))))
                if id in self.by_id:
                    links=self.by_id[parent].setdefault('links',[])
                    if id not in links: links.append(id)
                    continue
                detail=m.find('detaileddescription'); docs={}
                if detail is not None:
                    for item in detail.findall('.//parameteritem'):
                        for n in item.findall('parameternamelist/parametername'): docs[text(n)]=description(item.find('parameterdescription'))
                params=[]
                for x in m.findall('param'):
                    n=text(x.find('declname')) or text(x.find('defname')); typ=text(x.find('type'))
                    params.append(dict(name=n or '(unnamed)',type=typ,detail=docs.get(n,'')))
                secs=cpp_detail_sections(detail,{p['name'] for p in params if p['detail']})
                brief=cpp_brief(m.find('briefdescription'),detail,secs)
                for val in m.findall('enumvalue'):
                    secs.append(section(text(val.find('name')),description(val.find('briefdescription'))+' '+description(val.find('detaileddescription')),code=text(val.find('initializer')),language='cpp'))
                signature=(text(m.find('definition'))+' '+text(m.find('argsstring'))).strip() or None
                source=(loc.get('file','')+(':'+loc.get('line') if loc.get('line') else '')) if loc is not None else ''
                legacy='cpp/'+c.get('id','')+'.html'; anchor=ref.rsplit('_1',1)
                if len(anchor)==2: legacy='cpp/'+anchor[0]+'.html#'+anchor[1]
                self.add(id,name,parent=parent,kind='C++ · '+kind,desc=description(brief),sections=secs,signature=signature,parameters=params or None,source=source,legacy=legacy,language='cpp');count+=1
                descriptions[id]=brief
                if loc is not None and loc.get('file','').startswith('Engine/') and loc.get('file','').endswith('.hpp'):
                    self.cpp_type_sources.append((id,m,loc.get('file')=='Engine/fray/ipc/message.hpp'))
        for id,brief in descriptions.items():
            parts=description_parts(brief,self.by_id)
            if parts: self.by_id[id]['descriptionParts']=parts
        for c in compounds:
            owner_id=compound_ids.get(c.get('id',''))
            if not owner_id: continue
            owner=self.by_id[owner_id]
            for inner in c.findall('innerclass'):
                child_id=compound_ids.get(inner.get('refid'))
                if not child_id: continue
                child=self.by_id[child_id]
                if c.get('kind')=='file' and child.get('source')==owner.get('source'):
                    links=owner.setdefault('links',[])
                    if child_id not in links: links.append(child_id)
                elif c.get('kind') in ('class','struct','union') and child['title'].startswith(owner['title']+'::'):
                    remainder=child['title'][len(owner['title'])+2:]
                    if '::' in remainder: continue
                    old_parent=self.by_id[child['parent']]
                    old_parent['links'].remove(child_id)
                    child['parent']=owner_id
                    links=owner.setdefault('links',[])
                    if child_id not in links: links.append(child_id)
        for id,paths in declaration_files.items():
            for path in sorted(paths):
                file_id=file_ids.get(path)
                if not file_id: continue
                links=self.by_id[file_id].setdefault('links',[])
                if id not in links: links.append(id)
        if not count: raise ValueError('Doxygen extraction returned no entries')
        return count
    def cpp_types(self):
        """Attach type hover data to Engine header references after all targets exist."""
        for id,member,message_proto in self.cpp_type_sources:
            doc=self.by_id[id]
            for parameter,element in zip(doc.get('parameters') or [],member.findall('param')):
                parts=cpp_type_parts(element.find('type'),self.by_id,message_proto)
                if parts: parameter['typeParts']=parts
            signature=doc.get('signature')
            if signature:
                parts=cpp_signature_parts(signature,text(member.find('definition')),cpp_type_parts(member.find('type'),self.by_id,message_proto),doc.get('parameters') or [])
                if parts: doc['signatureParts']=parts
    def cpp_folders(self):
        """Nest Engine files beneath generated pages for their source folders."""
        files=[
            doc for doc in self.docs
            if doc.get('kind')=='C++ · file'
            and doc.get('source','').startswith('Engine/')
        ]
        for doc in files:
            parts=Path(doc['source']).relative_to('Engine').parts
            parent='engine'
            relative=[]
            for name in parts[:-1]:
                relative.append(name)
                path='/'.join(('Engine',*relative))
                id=stable('cpp-folder',path)
                if id not in self.by_id:
                    self.add(
                        id,
                        name,
                        parent=parent,
                        kind='C++ · folder',
                        desc=f'Source files in `{path}/`. The folder hierarchy mirrors the Engine tree.',
                        source=path+'/',
                        language='cpp')
                parent=id
            old_parent=self.by_id.get(doc.get('parent'))
            if old_parent and doc['id'] in old_parent.get('links',[]):
                old_parent['links'].remove(doc['id'])
            doc['parent']=parent
            self.by_id[parent].setdefault('links',[]).append(doc['id'])
    def consolidate_members(self):
        """Move fields and interface properties onto their owning reference pages."""
        removed=set(); member_targets={}
        for doc in self.docs:
            parent=self.by_id.get(doc.get('parent'))
            if not parent: continue
            cpp_field=doc.get('kind')=='C++ · variable' and parent.get('kind') in ('C++ · struct','C++ · class')
            ts_property=doc.get('kind')=='TypeScript · Property' and (
                parent.get('kind')=='TypeScript · Interface' or
                (parent.get('kind')=='TypeScript · Class' and parent.get('title','').startswith('main/')))
            if not (cpp_field or ts_property): continue
            member={key:value for key,value in doc.items()
                    if key not in ('category','icon','parent','language') and value is not None and value!=[]}
            parent.setdefault('members',[]).append(member)
            member_targets[doc['id']]=parent['id']+'/'+doc['id']
            parent['links']=[link for link in parent.get('links',[]) if link!=doc['id']]
            for child_id in doc.get('links',[]):
                child=self.by_id.get(child_id)
                if child and child.get('parent')==doc['id']: child['parent']=parent['id']
            removed.add(doc['id'])
        self.docs=[doc for doc in self.docs if doc['id'] not in removed]
        for id in removed: del self.by_id[id]
        for doc in self.docs:
            for entry in [doc,*doc.get('members',[])]:
                for piece in entry.get('descriptionParts',[]):
                    if piece.get('target') in member_targets: piece['target']=member_targets[piece['target']]
    def link_descriptions(self):
        """Add unique reference links to plain symbols and filenames in descriptions."""
        for doc in self.docs:
            for entry in [doc,*doc.get('members',[])]:
                description=entry.get('description','')
                parts=description_auto_parts(
                    description, entry.get('descriptionParts'), self.docs)
                if parts: entry['descriptionParts']=parts
    def typescript(self, data, definitions=None):
        """Add TypeDoc entries under their top-level process directory."""
        count=0; targets={}; descriptions={}; description_prefixes={}; type_sources={}
        def visit(n,parent,scope):
            nonlocal count
            if scope and not scope[0].startswith('main/') and n.get('flags',{}).get('isPrivate'): return
            name=n.get('name',''); kind=KINDS.get(n.get('kind'),'Reflection'); fullname=' / '.join([*scope,name]); id=stable('ts',fullname+'|'+kind+'|'+str(n.get('id','')))
            comment=n.get('comment',{}); secs=[]; signature=None; params=None
            signatures=n.get('signatures',[])
            summary=comment if part(comment) else next((sig.get('comment') for sig in signatures if part(sig.get('comment'))),{})
            desc=part(summary)
            if kind=='Constructor' and not desc and not n.get('sources') and len(signatures)==1 and not signatures[0].get('sources') and not signatures[0].get('parameters'):
                owner=self.by_id[parent]
                prefix='Constructs an instance of '+scope[-1]+' using the implicit default constructor.'
                desc=prefix
                if owner['description']!='No description supplied in the source.':
                    desc+=' '+owner['description']
                    summary=descriptions[parent]
                    description_prefixes[id]=prefix+' '
            for j,sig in enumerate(signatures):
                p=sig.get('parameters',[]); generics=sig.get('typeParameters',[]); generic='<'+', '.join(g.get('name','') for g in generics)+'>' if generics else ''
                declaration=name+generic+'('+', '.join(map(ts_param,p))+')'+(': '+ts_type(sig.get('type')) if sig.get('type') else '')
                if j==0:
                    signature=declaration; params=[dict(name=x.get('name',''),type=ts_type(x.get('type')),detail=part(x.get('comment'))) for x in p] or None
                else: secs.append(section('Overload '+str(j+1),part(sig.get('comment')),code=declaration,language='typescript'))
                suffix=' (overload '+str(j+1)+')' if len(signatures)>1 else ''
                if part(sig.get('comment')) and (len(signatures)>1 or part(sig.get('comment'))!=desc):
                    secs.append(section('Signature notes'+suffix,part(sig.get('comment'))))
                for result in tags(sig.get('comment'),'@returns'): secs.append(section('Return value'+suffix,result))
                for error in tags(sig.get('comment'),'@throws'): secs.append(section('Throws'+suffix,error))
            if signature is None and n.get('type'): signature=name+': '+ts_type(n.get('type'))
            for j,t in enumerate(comment.get('blockTags',[])):
                body=part(t,'content')
                if body: secs.append(section(t.get('tag','Notes').lstrip('@')+' '+str(j+1),body))
            sources=n.get('sources',[])
            def source_location(item):
                """Normalize TypeDoc source paths for reviewed internal declarations."""
                filename=Path(item.get('fileName',''))
                if scope and scope[0].startswith('main/') and filename.is_absolute():
                    filename=filename.relative_to(ROOT/'Electron')
                return filename.as_posix()+':'+str(item.get('line',''))
            source='; '.join(source_location(item) for item in sources)
            self.add(id,fullname,parent=parent,kind='TypeScript · '+kind,desc=desc,sections=secs,signature=signature,parameters=params,source=source,legacy='ts/index.html',language='typescript');count+=1
            if isinstance(n.get('id'),int): targets[n['id']]=id
            descriptions[id]=summary
            if scope and scope[0].startswith('main/'): type_sources[id]=n
            for ch in n.get('children',[]): visit(ch,id,[*scope,name])
        for ch in data.get('children',[]):
            name=ch.get('name','').lower(); parts=re.split(r'[/\\.]',name)
            group=parts[0] if parts[0] in ('main','renderer','shared') else 'shared'
            visit(ch,group,[])
        for id,comment in descriptions.items():
            parts=ts_description_parts(comment,targets)
            if parts:
                prefix=description_prefixes.get(id)
                self.by_id[id]['descriptionParts']=([{'text':prefix}] if prefix else [])+parts
        for id,node in type_sources.items():
            doc=self.by_id[id]; sigs=node.get('signatures',[])
            if sigs:
                sig=sigs[0]
                for param,source in zip(doc.get('parameters') or [],sig.get('parameters',[])):
                    parts=ts_type_parts(source.get('type'),targets,definitions or {})
                    if parts: param['typeParts']=parts
                parts=ts_signature_parts(doc['signature'],doc.get('parameters') or [],ts_type_parts(sig.get('type'),targets,definitions or {}))
            else:
                type_parts=ts_type_parts(node.get('type'),targets,definitions or {})
                parts=[{'text':node.get('name','')+': '},*type_parts] if type_parts else []
            if parts: doc['signatureParts']=parts
        if not count: raise ValueError('TypeDoc extraction returned no entries')
        return count
    def proto(self, decls):
        """Add protocol pages with clickable field and scalar type definitions.

        Resolving against all declarations lets fields link forward as well as backward.
        Each generated row keeps its original label, like an annotated schema listing.
        See proto_type_parts for resolution.
        """
        declarations={d['name'] for d in decls}
        for d in decls:
            rows=[]
            for m in d['members']:
                typ=(m.get('type') or d['kind'])+' · '+str(m['number'])+(' · oneof '+m['group'] if m.get('group') else '')
                row=dict(name=m['name'],type=typ,detail=m.get('doc',''))
                parts=proto_type_parts(typ,declarations)
                if parts: row['typeParts']=parts
                rows.append(row)
            self.add(stable('proto',d['name']),d['name'],parent='protocol',kind='Protobuf · '+d['kind'],desc=d.get('doc',''),parameters=rows,source='Schemas/fray.proto',legacy='protocol.html#'+d['name'],language='protobuf')
        if not decls: raise ValueError('Protocol extraction returned no declarations')
        return len(decls)

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--root',type=Path,default=ROOT)
    parser.add_argument('--xml',type=Path,required=True)
    parser.add_argument('--typedoc',type=Path,required=True)
    parser.add_argument('--reference-docs',type=Path,default=HERE.parents[0]/'reference')
    parser.add_argument('--output',type=Path,default=HERE/'src/generated.ts')
    args=parser.parse_args();root=args.root.resolve(); p=Portal()
    p.guide('overview','Introduction','book','A foundation for extensible creative software.')
    readme=(root/'README.md').read_text(); chunks=re.split(r'^#{2,3}\s+(.+?)\s*$',readme,flags=re.M)
    guides=[section(title.strip(),body.strip(),format='markdown') for title,body in zip(chunks[1::2],chunks[2::2]) if body.strip() and '<!-- docs:tests:start -->' not in body]
    architecture=(root/'tools/docs/frontend/architecture.md').read_text()
    architecture_chunks=re.split(r'^##\s+(.+?)\s*$',architecture,flags=re.M)
    architecture_sections=[section(title.strip(),body.strip(),format='markdown') for title,body in zip(architecture_chunks[1::2],architecture_chunks[2::2]) if body.strip()]
    if not architecture_sections: raise ValueError('Architecture guide has no sections')
    p.guide('architecture','Architecture','layers','How Fray’s design supports creative work.',sections=architecture_sections)
    p.guide('development','Core Features','terminal','Explore what Fray can do today, from application and project management to its workspace tools.',sections=[
        section('About these guides','These guides describe features that are already available in Fray.\n\nFor planned and remaining work, see [Project State](#state).',format='markdown'),
    ])
    for id,title,icon,desc in [
        ('application-management','Application Management','window','Manage Fray’s startup, application preferences, session and shutdown.'),
        ('project-management','Project Management','database','Create, open and manage projects and their files.'),
        ('panel-layout-system','Panel Layout System','layers','Arrange panels in fixed and canvas workspaces.'),
        ('console','Console','terminal','Review application activity, project logs and notifications.'),
        ('style-theme-editor','Style & Theme Editor','blocks','Preview and customize application button styles.'),
    ]:
        guide=(root/'tools/docs/frontend'/f'{id}.md').read_text()
        chunks=re.split(r'^##\s+(.+?)\s*$',guide,flags=re.M)
        sections=[section(heading.strip(),body.strip(),format='markdown') for heading,body in zip(chunks[1::2],chunks[2::2]) if body.strip()]
        if not sections: raise ValueError(f'{title} guide has no sections')
        p.guide(id,title,icon,desc,parent='development',sections=sections)
    state=[g for g in guides if any(x in g['title'].lower() for x in ('project','state','persistence','preferences','database','history'))]
    p.group('state','Project state','database','Project and persistence notes from the README.',sections=state or [section('Repository guide','See the README for project and persistence notes.')])
    p.group('engine','Engine','cpu','C++ classes, namespaces, files and symbols.',legacy='cpp/index.html')
    p.group('main','Electron Main','layers','Electron main-process modules.',legacy='ts/index.html')
    p.group('renderer','Renderer','window','Electron renderer modules.',legacy='ts/index.html')
    p.group('shared','Electron shared','code','Shared TypeScript modules and unclassified reflections.',legacy='ts/index.html')
    p.group('protocol','IPC Protocol','network','Messages and enums extracted from fray.proto.',legacy='protocol.html')
    p.group('tests','Tests','check','Tests listed from the repository.',legacy='tests.html')
    external=json.loads(subprocess.check_output(['node',str(HERE/'external-types.mjs'),str(args.typedoc)],cwd=root,text=True))
    cpp=p.cpp(args.xml)
    p.cpp_folders()
    apply_cpp_reference_docs(p.docs,args.reference_docs)
    ts=p.typescript(json.loads(args.typedoc.read_text()),external)
    for id,filename,description in [
        ('engine','engine.md','Follow the Engine from startup through its work and shutdown, then explore its source files.'),
        ('main','electron-main.md','Follow Electron Main from startup through its work and shutdown, then explore its modules.'),
        ('renderer','renderer.md','Follow the Renderer from startup through its work and shutdown, then explore its modules.'),
    ]:
        p.by_id[id]['description']=description
        p.by_id[id]['sections']=reference_guide(root/'tools/docs/frontend'/filename,p.docs)
    js="import {parseProto} from './tools/docs/build_docs.mjs'; import {readFileSync} from 'node:fs'; console.log(JSON.stringify(parseProto(readFileSync('Schemas/fray.proto','utf8'))));"
    proto=p.proto(json.loads(subprocess.check_output(['node','--input-type=module','-e',js],cwd=root,text=True)))
    p.cpp_types()
    tests=sorted(x for x in (root/'tests').iterdir() if re.search(r'_test\.(cpp|js)$',x.name))
    for f in tests:
        command='node --experimental-strip-types --test tests/'+f.name if f.suffix=='.js' else 'See the README test section for the C++ build command.'
        p.add(stable('test',f.name),f.name,parent='tests',kind='Test · '+('Node' if f.suffix=='.js' else 'C++'),desc='Test source in tests/.',source='tests/'+f.name,sections=[section('How to run',command)],legacy='tests.html')
    if not tests: raise ValueError('No test files were found')
    p.consolidate_members()
    p.link_descriptions()
    # Serialize as data rather than a huge TypeScript array literal. This avoids
    # compiler union expansion while retaining the Doc[] type at the API boundary.
    payload = json.dumps(p.docs, ensure_ascii=True, separators=(',', ':'))
    literal = json.dumps(payload, ensure_ascii=True)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(
        "import type { Doc } from './data';\n"
        "export const generatedDocs: Doc[] = JSON.parse(" + literal + ");\n",
        encoding='utf-8',
    )
    print(f'Generated {len(p.docs)} pages from {cpp} C++, {ts} TypeScript, {proto} protocol, and {len(tests)} test entries.')
if __name__=='__main__': main()
