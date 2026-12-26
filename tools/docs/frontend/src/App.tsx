import React from 'react';
import { docs, isGenerated, membersById, searchableDocs, type Doc, type Member } from './data';
import { filterReferenceEntries, referenceType } from './reference_filter';
import { GuideBody } from './GuideBody';
import { Description } from './Description';
import { TypeText } from './TypeText';
import { projectFeatures, type ProjectFeatureGroup } from './project_features';
import type { TypePart } from './data';
import wordmark from './fray-wordmark.svg';

const paths: Record<string,string> = {book:'M4 5h6a3 3 0 0 1 3 3v12a3 3 0 0 0-3-3H4z M20 5h-4a3 3 0 0 0-3 3v12a3 3 0 0 1 3-3h4z',layers:'m12 3 9 5-9 5-9-5 9-5z M3 12l9 5 9-5 M3 16l9 5 9-5',terminal:'M4 5h16v14H4z M7 9l3 3-3 3 M13 15h4',cpu:'M7 7h10v10H7z M9 2v5 M15 2v5 M9 17v5 M15 17v5 M2 9h5 M2 15h5 M17 9h5 M17 15h5',code:'m8 6-6 6 6 6 M16 6l6 6-6 6 M14 4l-4 16',window:'M3 4h18v16H3z M3 9h18 M9 9v11',blocks:'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',network:'M9 3h6v6H9z M3 15h6v6H3z M15 15h6v6h-6z M12 9v3H6v3 M12 12h6v3',database:'M4 6c0-4 16-4 16 0s-16 4-16 0z M4 6v12c0 4 16 4 16 0V6 M4 12c0 4 16 4 16 0',check:'M4 4h16v16H4z M8 12l3 3 5-6',search:'M16 16l5 5 M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0',sun:'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z M12 2v3 M12 19v3 M2 12h3 M19 12h3 M5 5l2 2 M17 17l2 2 M19 5l-2 2 M7 17l-2 2',moon:'M20 15a9 9 0 0 1-11-11 9 9 0 1 0 11 11z',arrow:'M4 12h15 M14 7l5 5-5 5',chevron:'m9 6 6 6-6 6',menu:'M3 6h18 M3 12h18 M3 18h18',close:'M6 6l12 12 M18 6 6 18',copy:'M8 8h12v12H8z M16 8V4H4v12h4',external:'M13 4h7v7 M20 4l-9 9 M10 4H4v16h16v-6',github:'M9 19c-4 1-4-2-6-2m12 4v-4c0-1 .1-2-.5-2.5 3-.3 6-1.5 6-6a5 5 0 0 0-1.5-3.5 4.5 4.5 0 0 0-.1-3.5S17.7 2 15 4a12 12 0 0 0-6 0C6.3 2 5 2 5 2a4.5 4.5 0 0 0-.1 3.5A5 5 0 0 0 3.5 9c0 4.5 3 5.7 6 6-.6.5-.6 1.5-.5 2.5V21'};
function Icon({name,size=18}:{name:string;size?:number}) {return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]||paths.book}/></svg>}
const slug=(s:string)=>s.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
/** Resolves page and legacy member hashes to their current page and anchor.
 * @param hash URL hash to resolve.
 * @returns The page ID and optional in-page anchor.
 */
export function resolveRoute(hash:string):{id:string;anchor?:string} {
 const [id,anchor]=hash.slice(1).split('/');
 const member=membersById.get(id);
 if(member)return {id:member.doc.id,anchor:id};
 return docs.some(doc=>doc.id===id)?{id,anchor}:{id:'overview'};
}
/** @returns The current documentation page ID. */
const getRoute=()=>resolveRoute(location.hash).id;
/** Ranks matching reference pages and members by how closely their names match.
 * @param entries Searchable documentation entries in their original order.
 * @param query User-entered search text.
 * @returns Up to 100 matches, with the closest names first.
 */
export function searchReference(entries:Doc[],query:string):Doc[] {
 const q=query.trim().toLowerCase();
 if(!q)return entries.slice(0,100);
 const matches:{doc:Doc;rank:number}[]=[];
 for(const doc of entries){
  const title=doc.title.toLowerCase();
  const name=title.split(/::| \/ |[\\/]/).at(-1) || title;
  let rank:number;
  if(title===q)rank=0;
  else if(name===q)rank=1;
  else if(title.startsWith(q))rank=2;
  else if(name.startsWith(q))rank=3;
  else if(title.includes(q))rank=4;
  else if([doc.title,doc.category,doc.description,doc.signature,doc.source,...(doc.parameters||[]).map(p=>p.name+' '+p.type+' '+p.detail),...doc.sections.map(s=>s.title+' '+s.body+' '+(s.code||''))].join(' ').toLowerCase().includes(q))rank=5;
  else continue;
  matches.push({doc,rank});
 }
 return matches.sort((a,b)=>a.rank-b.rank).slice(0,100).map(match=>match.doc);
}
const readTheme=(): 'dark'|'light'=>{try{return localStorage.getItem('fray-docs-theme')==='light'?'light':'dark'}catch{return 'dark'}};
/** Shows the current process boundaries and planned plug-in integration.
 * @returns The conceptual process model.
 */
function Architecture(){return <div className="architecture">
 <div className="diagram-label"><span>Process Model</span></div>
 <div className="diagram process-model">
  <div className="process-box">
   <div className="process-heading"><b>Fray Engine</b></div>
   <p>Native services &amp; authoritative state</p>
   <div className="process-box nested">
    <div className="process-heading"><b>Engine</b><em>C++</em></div>
    <p>Owns state, persistence &amp; native services</p>
   </div>
   <div className="process-connection"><span>TCP / Protobuf</span></div>
   <div className="process-box nested is-planned" role="group" aria-label="Engine Plug-in Wrapper, planned">
    <div className="process-heading"><b>Engine Plug-in Wrapper</b><em>Executable</em></div>
    <p>Manages plug-in lifecycle &amp; Engine IPC</p>
    <div className="process-box nested">
     <div className="process-heading"><b>Engine Plug-in</b><em>Shared Library</em></div>
     <p>User-developed</p>
    </div>
   </div>
  </div>
  <div className="process-connection engine-electron"><span>TCP / Protobuf</span></div>
  <div className="process-box process-electron-group">
   <div className="process-heading"><b>Electron</b></div>
   <div className="process-electron">
    <div className="process-box nested">
     <div className="process-heading"><b>Main</b><em>TS</em></div>
     <p>Manages renderers</p>
    </div>
    <div className="process-ipc"><span>Electron IPC</span></div>
    <div className="process-box nested">
     <div className="process-heading"><b>Renderer</b><em>TS</em></div>
     <p>Hosts the workspace and interface</p>
     <div className="process-box nested">
      <div className="process-heading"><b>User Interface</b><em>TS / TSX</em></div>
      <p>State subscriptions &amp; message dispatch</p>
     </div>
     <div className="process-connection"><span>React Context</span></div>
     <div className="process-box nested is-planned" role="group" aria-label="UI Plug-in Wrapper, planned">
      <div className="process-heading"><b>UI Plug-in Wrapper</b><em>TS</em></div>
      <p>Manages plug-in lifecycle &amp; UI IPC</p>
      <div className="process-box nested">
       <div className="process-heading"><b>UI Plug-in</b><em>HTML / CSS / JS</em></div>
       <p>User-developed</p>
      </div>
     </div>
    </div>
   </div>
  </div>
 </div>
</div>}
/** Displays source text with optional type definitions and an unchanged copy value. */
class Code extends React.Component<{code:string;language?:string;parts?:TypePart[]},{copied:boolean}>{
 state={copied:false};
 /** Copies the original source text to the clipboard. */
 async copy(){try{await navigator.clipboard.writeText(this.props.code);this.setState({copied:true});}catch{const el=document.createElement('textarea');el.value=this.props.code;document.body.append(el);el.select();const ok=document.execCommand('copy');el.remove();this.setState({copied:ok});}}
 /** @returns The highlighted source block and its copy control. */
 render(){const {code,language='cpp',parts}=this.props;return <div className="codeblock"><div className="codebar"><span>{language.toUpperCase()}</span><button onClick={()=>void this.copy()}><Icon name="copy" size={14}/>{this.state.copied?'Copied':'Copy'}</button></div><pre><code><TypeText text={code} parts={parts} highlight/></code></pre></div>}
}
/** Renders the documentation landing page.
 * @returns The introduction and links to the architecture and reference.
 */
function Overview(){return <>
<h1>Create with<br/>precision<span className="accent">.</span></h1><p className="lead">Understand Fray from the inside out. Explore its architecture, native Engine, interface and the contracts that connect them.</p><div className="hero-actions"><a className="primary" href="#architecture">Explore architecture <Icon name="arrow" size={16}/></a><a className="secondary" href="#engine">API reference <Icon name="chevron" size={15}/></a></div></>}
const referenceById=new Map(docs.filter(doc=>doc.category==='Reference').map(doc=>[doc.id,doc]));
const engineFiles=new Map([...referenceById.values()].filter(doc=>doc.kind==='C++ · file').map(doc=>[doc.source,doc]));
/** Selects the sidebar owner without changing canonical reference links.
 * @param doc Reference page to locate.
 * @returns Its source file for Engine declarations, or its existing parent.
 */
function navigationParent(doc:Doc):string|undefined {
 const owner=doc.parent?referenceById.get(doc.parent):undefined;
 if(doc.language==='cpp'&&doc.kind!=='C++ · file'&&doc.kind!=='C++ · folder'&&
    (doc.parent==='engine'||owner?.kind==='C++ · namespace')) {
  const file=engineFiles.get(doc.source?.replace(/:\d+$/,''));
  if(file)return file.id;
 }
 return doc.parent;
}
const referenceChildren=new Map<string,Doc[]>();
for(const doc of referenceById.values()) {
 const parent=navigationParent(doc);
 if(parent)referenceChildren.set(parent,[...(referenceChildren.get(parent)||[]),doc]);
}
const processRoots=['engine','main','renderer'];
const processOrder=new Map(processRoots.map(id=>[id,new Map<string,number>()]));
const narrativeOrder=new Map<string,number>();
for(const root of processRoots) {
 const order=processOrder.get(root)!;
 for(const section of referenceById.get(root)?.sections||[]) {
  for(const match of section.body.matchAll(/\]\(#([^)]+)\)/g)) {
   const target=referenceById.get(match[1]);
   let owner=target;
   if(root==='engine')owner=target&&engineFiles.get(target.source?.replace(/:\d+$/,''));
   else {
    const seen=new Set<string>();
    while(owner?.parent&&owner.parent!==root&&!seen.has(owner.id)) {
     seen.add(owner.id);
     owner=referenceById.get(owner.parent);
    }
    if(owner?.parent!==root)owner=undefined;
   }
   if(!owner)continue;
   if(target&&!narrativeOrder.has(target.id))narrativeOrder.set(target.id,narrativeOrder.size);
   if(!order.has(owner.id))order.set(owner.id,order.size);
  }
 }
}
for(const root of processRoots) {
 const order=processOrder.get(root)!;
 referenceChildren.get(root)?.sort((a,b)=>
  (root==='engine'?(a.kind==='C++ · folder'?0:1)-(b.kind==='C++ · folder'?0:1):0)||
  (order.get(a.id)??Number.MAX_SAFE_INTEGER)-(order.get(b.id)??Number.MAX_SAFE_INTEGER)||
  a.title.localeCompare(b.title));
}
for(const [parent,children] of referenceChildren) {
 const owner=referenceById.get(parent);
 if(owner?.kind==='C++ · folder') children.sort((a,b)=>
  (a.kind==='C++ · folder'?0:1)-(b.kind==='C++ · folder'?0:1)||
  (a.source||a.title).localeCompare(b.source||b.title));
 else if(owner?.kind==='C++ · file'||owner?.title.startsWith('main/')||owner?.title.startsWith('renderer/'))
  children.sort((a,b)=>(narrativeOrder.get(a.id)??Number.MAX_SAFE_INTEGER)-(narrativeOrder.get(b.id)??Number.MAX_SAFE_INTEGER));
}
const referenceGroups = [
 {id:'group-engine',title:'Fray Engine',icon:'cpu',items:[
  {id:'engine',title:'Engine',icon:'cpu'},
  {title:'Engine Plug-in Wrapper',icon:'blocks'},
  {title:'Engine Plug-in',icon:'blocks'},
  {title:'Shared Infrastructure',icon:'code'},
 ]},
 {id:'group-electron',title:'Electron',icon:'window',items:[
  {id:'main',title:'Main',icon:'layers'},
  {id:'renderer',title:'Renderer',icon:'window'},
  {title:'UI Plug-in Wrapper',icon:'blocks'},
  {title:'UI Plug-in',icon:'blocks'},
  {id:'shared',title:'Shared Infrastructure',icon:'code'},
 ]},
 {id:'group-schemas',title:'Schemas',icon:'database',items:[
  {id:'protocol',title:'Protobuf',icon:'network'},
  {title:'SQLite',icon:'database'},
  {title:'JSON',icon:'code'},
 ]},
];
/** Gets the sidebar label for a reference root, or the document's own title.
 * @param doc Document linked by a navigation control.
 * @returns The matching navigation label.
 */
function navigationTitle(doc:Doc):string {
 return referenceGroups.flatMap(group=>group.items).find(item=>item.id===doc.id)?.title||doc.title;
}
/** Displays the introductory pages and Project State above the reference tree.
 * @param activeId Current page ID.
 * @param activeAnchor Current member anchor, if any.
 * @returns The primary sidebar navigation.
 */
export function PrimaryNavigation({activeId}:{activeId:string}) {
 const featurePages=docs.filter(doc=>doc.parent==='development'&&doc.category==='Getting started');
 const inFeatures=activeId==='development'||featurePages.some(doc=>doc.id===activeId);
 const [featuresOpen,setFeaturesOpen]=React.useState(inFeatures);
 React.useEffect(()=>{if(inFeatures)setFeaturesOpen(true);},[activeId,inFeatures]);
 const pages=docs.filter(doc=>doc.category==='Getting started'&&!doc.parent&&doc.id!=='overview')
  .flatMap(doc=>doc.id==='development'?[doc,...docs.filter(page=>page.id==='state')]:[doc]);
 return <nav aria-label="General documentation">{pages.map(doc=>doc.id==='development'?<div key={doc.id}>
  <div className="nav-row"><button className="nav-toggle" type="button" aria-label={`${featuresOpen?'Collapse':'Expand'} ${doc.title}`} aria-expanded={featuresOpen} aria-controls={featuresOpen?'nav-core-features':undefined} onClick={()=>setFeaturesOpen(open=>!open)}><Icon name="chevron" size={15}/></button><a href={'#'+doc.id} aria-current={activeId===doc.id?'page':undefined} className={'nav-link'+(activeId===doc.id?' active':'')}><Icon name={doc.icon} size={16}/><span>{doc.title}</span>{activeId===doc.id&&<span className="active-dot"/>}</a></div>
  {featuresOpen&&<ul id="nav-core-features" className="nav-children">{featurePages.map(page=><li key={page.id}><a href={'#'+page.id} aria-current={activeId===page.id?'page':undefined} className={'nav-link child'+(activeId===page.id?' active':'')}><Icon name={page.icon} size={15}/><span>{page.title}</span>{activeId===page.id&&<span className="active-dot"/>}</a></li>)}</ul>}
 </div>:<a key={doc.id} href={'#'+doc.id} aria-current={activeId===doc.id?'page':undefined} className={'nav-link'+(activeId===doc.id?' active':'')}><Icon name={doc.icon} size={16}/><span>{doc.title}</span>{activeId===doc.id&&<span className="active-dot"/>}</a>)}</nav>;
}
/** Renders a reference page and its expanded child pages.
 * @param doc Reference page represented by this node.
 * @param parent Parent page, when nested.
 * @param labelOverride Sidebar label for a grouped root page.
 * @param activeId Current page ID.
 * @param expanded IDs of expanded branches.
 * @param onToggle Changes a branch's expanded state.
 * @returns A navigable reference-tree node.
 */
function ReferenceNode({doc,parent,labelOverride,activeId,activeAnchor,expanded,onToggle}:{doc:Doc;parent?:Doc;labelOverride?:string;activeId:string;activeAnchor?:string;expanded:Set<string>;onToggle:(id:string)=>void}) {
 const children=referenceChildren.get(doc.id)||[];
 const members=doc.members||[];
 const open=expanded.has(doc.id);
 const memberActive=activeId===doc.id&&members.some(member=>member.id===activeAnchor);
 const prefix=parent && [parent.title+'::',parent.title+' / '].find(value=>doc.title.startsWith(value));
 const label=labelOverride||(prefix?doc.title.slice(prefix.length):
  parent&&(parent.id==='main'||parent.id==='renderer')?doc.title.replace(/^(main|renderer)\//,''):doc.title);
 return <li><div className="nav-row">
  {children.length+members.length>0?<button className="nav-toggle" type="button" aria-label={`${open?'Collapse':'Expand'} ${label}`} aria-expanded={open} aria-controls={open?'nav-'+doc.id:undefined} onClick={()=>onToggle(doc.id)}><Icon name="chevron" size={15}/></button>:<span className="nav-toggle-spacer" aria-hidden="true"/>}
  <a href={'#'+doc.id} aria-current={activeId===doc.id&&!memberActive?'page':undefined} className={'nav-link'+(activeId===doc.id&&!memberActive?' active':'')+(parent||labelOverride?' child':'')}><Icon name={doc.icon} size={15}/><span>{label}</span>{activeId===doc.id&&!memberActive&&<span className="active-dot"/>}</a>
 </div>{open&&(children.length>0||members.length>0)&&<ul id={'nav-'+doc.id} className="nav-children">{children.map(child=><ReferenceNode key={child.id} doc={child} parent={doc} activeId={activeId} activeAnchor={activeAnchor} expanded={expanded} onToggle={onToggle}/>)}{members.map(member=><li key={member.id}><div className="nav-row"><span className="nav-toggle-spacer" aria-hidden="true"/><a href={'#'+doc.id+'/'+member.id} aria-current={memberActive&&activeAnchor===member.id?'location':undefined} className={'nav-link child'+(memberActive&&activeAnchor===member.id?' active':'')}><Icon name="code" size={15}/><span>{doc.language==='cpp'?member.title.split('::').pop():member.title.split(' / ').pop()}</span>{memberActive&&activeAnchor===member.id&&<span className="active-dot"/>}</a></div></li>)}</ul>}</li>;
}
/** Shows the reference hierarchy and opens the current page's ancestor path.
 * @param activeId Current page ID.
 * @param activeAnchor Current member anchor, if any.
 * @returns Expandable navigation for the reference pages.
 */
export function ReferenceNavigation({activeId,activeAnchor}:{activeId:string;activeAnchor?:string}) {
 const ancestors=React.useMemo(()=>{
  const current=referenceById.get(activeId);
  const path:string[]=current?.members?.some(member=>member.id===activeAnchor)?[activeId]:[];
  const seen=new Set<string>();let root=activeId;let parent=current&&navigationParent(current);
  while(parent&&!seen.has(parent)) {seen.add(parent);path.push(parent);root=parent;const doc=referenceById.get(parent);parent=doc&&navigationParent(doc);}
  const group=referenceGroups.find(entry=>entry.items.some(item=>item.id===root));
  if(group)path.push(group.id);
  return path;
 },[activeId,activeAnchor]);
 const [expanded,setExpanded]=React.useState(()=>new Set(ancestors));
 const nav=React.useRef<HTMLElement>(null);
 const lastScrolled=React.useRef<string>();
 React.useEffect(()=>setExpanded(current=>ancestors.every(id=>current.has(id))?current:new Set([...current,...ancestors])),[ancestors]);
 React.useEffect(()=>{
  const activeKey=activeId+'/'+(activeAnchor||'');
  if(lastScrolled.current===activeKey)return;
  const active=nav.current?.querySelector<HTMLElement>('[aria-current="page"],[aria-current="location"]');
  const sidebar=nav.current?.closest<HTMLElement>('.sidebar');
  if(!active||!sidebar){lastScrolled.current=undefined;return;}
  const item=active.getBoundingClientRect();const bounds=sidebar.getBoundingClientRect();
  if(item.top<bounds.top+8)sidebar.scrollTop+=item.top-bounds.top-8;
  else if(item.bottom>bounds.bottom-8)sidebar.scrollTop+=item.bottom-bounds.bottom+8;
  lastScrolled.current=activeKey;
 },[activeId,activeAnchor,expanded]);
 /** Toggles a single branch without changing the current page.
  * @param id Branch page ID.
  */
 const toggle=(id:string)=>setExpanded(current=>{const next=new Set(current);if(next.has(id))next.delete(id);else next.add(id);return next;});
 const groupedIds=new Set(referenceGroups.flatMap(group=>group.items.map(item=>item.id).filter(Boolean)));
 return <nav ref={nav} aria-label="Reference"><h3>Reference</h3><ul className="nav-tree">
  {referenceGroups.map(group=><li key={group.id}>
   <button className="nav-group" type="button" aria-expanded={expanded.has(group.id)} aria-controls={expanded.has(group.id)?'nav-'+group.id:undefined} onClick={()=>toggle(group.id)}><span className="nav-toggle"><Icon name="chevron" size={15}/></span><span className="nav-link"><Icon name={group.icon} size={15}/><span>{group.title}</span></span></button>
   {expanded.has(group.id)&&<ul id={'nav-'+group.id} className="nav-children">{group.items.map(item=>{
    const doc=item.id&&referenceById.get(item.id);
    return doc?<ReferenceNode key={item.id} doc={doc} labelOverride={item.title} activeId={activeId} activeAnchor={activeAnchor} expanded={expanded} onToggle={toggle}/>:<li key={item.title}><div className="nav-row"><span className="nav-toggle-spacer" aria-hidden="true"/><button className="nav-link child nav-disabled" type="button" disabled><Icon name={item.icon} size={15}/><span>{item.title}</span></button></div></li>;
   })}</ul>}
  </li>)}
  {docs.filter(doc=>doc.category==='Reference'&&!doc.parent&&doc.id!=='state'&&!groupedIds.has(doc.id)).map(doc=><ReferenceNode key={doc.id} doc={doc} activeId={activeId} activeAnchor={activeAnchor} expanded={expanded} onToggle={toggle}/>)}
 </ul></nav>;
}
/** Displays a consolidated member with its original documentation and source.
 * @param member Member to display.
 * @param doc Owning documentation page.
 * @returns The member's anchored reference row.
 */
function MemberRow({member,doc}:{member:Member;doc:Doc}) {
 const name=doc.language==='cpp'?member.title.split('::').pop():member.title.split(' / ').pop();
 return <div className="member-row" id={member.id}>
  <a className="member-name" href={'#'+doc.id+'/'+member.id}><code>{name}</code></a>
  {member.signature&&<code className="member-signature"><TypeText text={member.signature} parts={member.signatureParts} highlight/></code>}
  <div className="member-description"><Description doc={member}/></div>
  {member.parameters?.map(param=><p className="member-detail" key={param.name+':'+param.type}><code>{param.name}</code> <TypeText text={param.type} parts={param.typeParts}/> {param.detail}</p>)}
  {member.sections?.map(section=><div className="member-detail" key={section.title}><strong>{section.title}</strong>{section.format==='markdown'?<GuideBody body={section.body}/>:<p>{section.body}</p>}{section.code&&<Code code={section.code} language={section.language}/>}</div>)}
  {member.links?.map(id=>{const target=searchableDocs.find(entry=>entry.id===id);return target&&<p className="member-detail" key={id}><a href={'#'+id}>{target.title}</a></p>})}
  {(member.source||member.legacy)&&<div className="member-source">{member.source&&<code>{member.source}</code>}{member.legacy&&<a href={member.legacy}>Original reference <Icon name="external" size={12}/></a>}</div>}
 </div>;
}
/** Shows progress through the explicitly listed features.
 * @param groups Feature groups to count.
 * @returns A progress summary based on the checklist.
 */
export function ProjectProgress({groups}:{groups:ProjectFeatureGroup[]}) {
 const features=groups.flatMap(group=>group.features);
 const completed=features.filter(feature=>feature.done).length;
 const total=features.length;
 const percent=total?Math.round(completed/total*100):0;
 return <div className="feature-progress">
  <div className="feature-progress-heading"><strong>Checklist progress</strong><strong>{percent}%</strong></div>
  <progress aria-label="Listed features completed" max={total||1} value={completed}/>
  <p>{completed} completed <span aria-hidden="true">·</span> {total-completed} remaining</p>
  <small>Progress counts only the items listed below; it is not a measure of Fray's overall completeness. This checklist is maintained as features change.</small>
 </div>;
}
/** Renders a documentation page and filters its linked reference entries by type.
 * @param doc Documentation page to display.
 * @param anchor Current in-page anchor, if any.
 * @returns The page and its available reference entries.
 */
export function Reference({doc,anchor}:{doc:Doc;anchor?:string}){
 const memberAnchor=doc.members?.some(member=>member.id===anchor)?anchor:undefined;
 const [filter,setFilter]=React.useState<{docId:string;type:string;anchor?:string}>({docId:doc.id,type:'All types',anchor:memberAnchor});
 const [collapsedGroups,setCollapsedGroups]=React.useState<Set<string>>(()=>new Set(projectFeatures.map(group=>slug(group.title))));
 React.useEffect(()=>{
  if(doc.id==='state'&&anchor)setCollapsedGroups(current=>{
   if(!current.has(anchor))return current;
   const next=new Set(current);next.delete(anchor);return next;
  });
 },[doc.id,anchor]);
 const selectedType=filter.docId===doc.id&&filter.anchor===memberAnchor?filter.type:'All types';
 const processRoot=processRoots.includes(doc.id);
 const entries=processRoot?(referenceChildren.get(doc.id)||[]):(doc.links??[]).map(link=>searchableDocs.find(d=>d.id===link)).filter((entry):entry is Doc=>entry!==undefined);
 const members=doc.members??[];
 const types=[...new Set([...entries,...members].map(entry=>referenceType(entry.kind)))].sort((a,b)=>a.localeCompare(b));
 const visible=filterReferenceEntries(entries,selectedType);
 const visibleMembers=filterReferenceEntries(members,selectedType);
 return <>
  {doc.parent&&doc.category==='Reference'&&<div className="eyebrow"><Icon name={doc.icon} size={15}/>{doc.kind||doc.category.toUpperCase()}</div>}
  <h1 className="reference-title">{doc.title}<span className="accent"></span></h1><Description doc={doc}/>
  {doc.id==='state'&&<ProjectProgress groups={projectFeatures}/>}
  {doc.category==='Reference'&&doc.id!=='state'&&!processRoot&&<label className="reference-filter"><span>Filter by type</span><span className="reference-filter-control"><select value={selectedType} onChange={event=>setFilter({docId:doc.id,type:event.target.value,anchor:memberAnchor})} disabled={!entries.length&&!members.length}><option>All types</option>{types.map(type=><option key={type} value={type}>{type}</option>)}</select><Icon name="chevron" size={14}/></span></label>}
  {doc.signature&&<section id="signature" className="doc-section"><h2>Signature</h2><Code code={doc.signature} language={doc.language} parts={doc.signatureParts}/></section>}
  {doc.parameters&&<section id="parameters" className="doc-section"><h2>{doc.language==='protobuf'?'Fields and values':'Parameters'}</h2><div className="param-table">{doc.parameters.map(p=><div className="param" key={p.name+':'+p.type}><div><code>{p.name}</code><small><TypeText text={p.type} parts={p.typeParts}/></small></div><p>{p.detail}</p></div>)}</div></section>}
  {members.length>0&&<section id="members" className="doc-section"><h2>Members <small className="count">{visibleMembers.length}</small></h2><div className="member-list">{visibleMembers.map(member=><MemberRow key={member.id} member={member} doc={doc}/>)}</div></section>}
  {doc.id==='state'?projectFeatures.map(group=>{
   const id=slug(group.title),open=!collapsedGroups.has(id),total=group.features.length,completed=group.features.filter(feature=>feature.done).length;
   return <section className="doc-section feature-group" id={id} key={group.title}>
    <div className="feature-group-heading">
     <h2><button type="button" aria-expanded={open} aria-controls={id+'-features'} onClick={()=>setCollapsedGroups(current=>{const next=new Set(current);if(next.has(id))next.delete(id);else next.add(id);return next;})}><Icon name="chevron" size={15}/><span>{group.title}</span></button></h2>
     <div className="feature-group-progress"><progress aria-label={group.title+' features completed'} max={total||1} value={completed}/><span>{completed} / {total}</span></div>
    </div>
    <ul className="feature-list" id={id+'-features'} hidden={!open}>{group.features.map(feature=><li key={feature.title}><label><input type="checkbox" checked={feature.done} disabled/><span>{feature.title}</span></label></li>)}</ul>
   </section>;
  }):doc.sections.map(s=><section className="doc-section" id={slug(s.title)} key={s.title}><h2>{s.title}</h2>{s.format==='markdown'?<GuideBody body={s.body}/>:<p className="body-copy">{s.body}</p>}{s.code&&<Code code={s.code} language={s.language}/>} {doc.id==='architecture'&&s.title==='Process boundaries'&&<Architecture/>}{doc.id==='build-frame'&&s.title==='Frame layout'&&<div className="frame-layout">{[['Prefix','23 bytes'],['Header','Variable'],['Payload','Variable']].map(([a,b])=><div key={a}><b>{a}</b><small>{b}</small></div>)}</div>}</section>)}
  {entries.length>0&&<section className="doc-section" id="entries"><h2>{doc.id==='development'?'Core features':'Reference entries'} <small className="count">{visible.length}</small></h2>{processRoot&&<label className="reference-filter"><span>Filter by type</span><span className="reference-filter-control"><select value={selectedType} onChange={event=>setFilter({docId:doc.id,type:event.target.value,anchor:memberAnchor})}><option>All types</option>{types.map(type=><option key={type} value={type}>{type}</option>)}</select><Icon name="chevron" size={14}/></span></label>}<div className="entry-list">{visible.map(target=><a key={target.id} href={'#'+target.id}><Icon name={target.icon} size={15}/><span><b>{target.title}</b><small>{target.kind||target.description}</small></span><Icon name="chevron" size={14}/></a>)}</div></section>}
  {(doc.source||doc.legacy)&&<section className="doc-section" id="source"><h2>Source</h2>{doc.source&&<p className="body-copy"><code>{doc.source}</code></p>}{doc.legacy&&<p className="body-copy"><a className="secondary" href={doc.legacy}>Open original reference <Icon name="external" size={14}/></a></p>}</section>}
 </>;
}
type State={id:string;theme:'dark'|'light';search:boolean;query:string;selected:number;mobile:boolean};
export class App extends React.Component<Record<string,never>,State>{state:State={id:getRoute(),theme:readTheme(),search:false,query:'',selected:0,mobile:false};searchInput:HTMLInputElement|null=null;searchButton:HTMLButtonElement|null=null;
 componentDidMount(){window.addEventListener('hashchange',this.onHash);window.addEventListener('keydown',this.onKey);document.documentElement.dataset.theme=this.state.theme;this.scrollAnchor();}
 componentWillUnmount(){window.removeEventListener('hashchange',this.onHash);window.removeEventListener('keydown',this.onKey);}
 onHash=()=>{const id=getRoute();this.setState({id,mobile:false},()=>this.scrollAnchor());};
 /** Scrolls to the resolved page section or consolidated member. */
 scrollAnchor=()=>{const anchor=resolveRoute(location.hash).anchor;if(anchor)requestAnimationFrame(()=>document.getElementById(anchor)?.scrollIntoView());else window.scrollTo(0,0);};
 openSearch=()=>this.setState({search:true,query:'',selected:0},()=>this.searchInput?.focus());
 closeSearch=()=>this.setState({search:false},()=>this.searchButton?.focus());
 onKey=(e:KeyboardEvent)=>{if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='k'){e.preventDefault();this.state.search?this.closeSearch():this.openSearch();}else if(e.key==='Escape'){if(this.state.search)this.closeSearch();else this.setState({mobile:false});}};
 /** @returns Matching pages and consolidated members for the search palette. */
 results=()=>searchReference(searchableDocs,this.state.query);
 choose=(id:string)=>{location.hash=id;this.closeSearch();};
 toggleTheme=()=>{const theme=this.state.theme==='dark'?'light':'dark';document.documentElement.dataset.theme=theme;try{localStorage.setItem('fray-docs-theme',theme)}catch{}this.setState({theme});};
 searchKey=(e:React.KeyboardEvent)=>{const results=this.results();if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();this.setState(s=>({selected:Math.max(0,Math.min(results.length-1,s.selected+(e.key==='ArrowDown'?1:-1)))}));}if(e.key==='Enter'&&results[this.state.selected]){e.preventDefault();this.choose(results[this.state.selected].id);}};
 /** @returns The documentation shell for the current page. */
 render(){const {id,theme,search,query,selected,mobile}=this.state;const doc=docs.find(d=>d.id===id)!;const i=docs.indexOf(doc);const ancestors:Doc[]=[];let parent=doc.parent;while(parent){const ancestor=docs.find(d=>d.id===parent);if(!ancestor||ancestors.includes(ancestor))break;ancestors.unshift(ancestor);parent=ancestor.parent;}const toc=[...(doc.signature?['Signature']:[]),...(doc.parameters?[doc.language==='protobuf'?'Fields and values':'Parameters']:[]),...(doc.members?.length?['Members']:[]),...doc.sections.map(s=>s.title),...(doc.links?.length?[doc.id==='development'?'Core features':'Reference entries']:[]),...(doc.source||doc.legacy?['Source']:[])];return <><header className="header"><div className="brand-wrap">{id!=='overview'&&<button className="icon-button mobile-toggle" aria-label="Toggle navigation" onClick={()=>this.setState({mobile:!mobile})}><Icon name={mobile?'close':'menu'}/></button>}
<a className="brand" href="#overview"><span className="actual-logo" role="img" aria-label="Fray"><svg className="logo-wordmark" viewBox="0 0 186.19 51.74" aria-hidden="true"><mask id="logo-wordmark-mask" maskUnits="userSpaceOnUse"><image href={wordmark} x="61.2" y="10.61" width="122.35" height="30.56"/></mask><rect width="186.19" height="51.74" fill="var(--text)" mask="url(#logo-wordmark-mask)"/></svg><svg className="logo-bars" viewBox="0 0 186.19 51.74" aria-hidden="true">{[0,12,24,36,48].map(x=><g key={x}><rect className="logo-bar-mark" x={x} y="7.99" width="8" height="32" rx="4"/><rect className="logo-bar-hit" x={x} y="4" width="12" height="40"/></g>)}</svg></span></a>

</div><button ref={el=>{this.searchButton=el;}} className="search-trigger" onClick={this.openSearch}><Icon name="search" size={17}/><span>Search documentation...</span><kbd>Ctrl / ⌘ K</kbd></button><div className="header-actions"><button className="icon-button" aria-label={theme==='dark'?'Switch to light theme':'Switch to dark theme'} onClick={this.toggleTheme}><Icon name={theme==='dark'?'sun':'moon'} size={20}/></button><a className="icon-button github" aria-label="GitHub repository" href="https://github.com/tjedited/Fray-V0.0.0" target="_blank" rel="noreferrer"><Icon name="github" size={21}/></a></div></header><div className={'shell'+(id==='overview'?' overview-shell':'')}>{id!=='overview'&&mobile&&<button className="mobile-overlay" aria-label="Close navigation" onClick={()=>this.setState({mobile:false})}/>}
{id!=='overview'&&<aside className={'sidebar'+(mobile?' open':'')}><div className="sidebar-inner"><div className="version"><span className="dot"/><span>{isGenerated?"Developer docs":"Developer preview"}</span><code>v0.0.0</code></div>
<PrimaryNavigation activeId={id}/>
<ReferenceNavigation activeId={id} activeAnchor={resolveRoute(location.hash).anchor}/></div>
</aside>}<main className="main" id="main">
{id!=='overview'&&<div className="breadcrumb"><span>Documentation</span>{!(doc.category==='Getting started'||doc.id==='state')&&<><Icon name="chevron" size={13}/><span>{doc.category}</span></>}{ancestors.map(a=><React.Fragment key={a.id}><Icon name="chevron" size={13}/><a href={"#"+a.id}>{navigationTitle(a)}</a></React.Fragment>)}<Icon name="chevron" size={13}/><b>{doc.title}</b></div>}
{id==='overview'?<Overview/>:<Reference doc={doc} anchor={resolveRoute(location.hash).anchor}/>}
{id!=='overview'&&<div className="pagination">{i>0&&<a href={'#'+docs[i-1].id} aria-label={'Previous: '+navigationTitle(docs[i-1])}><b><span className="pagination-back-arrow"><Icon name="arrow" size={15}/></span>{navigationTitle(docs[i-1])}</b></a>}{i<docs.length-1&&<a className="next" href={'#'+docs[i+1].id} aria-label={'Next: '+navigationTitle(docs[i+1])}><b>{navigationTitle(docs[i+1])}<Icon name="arrow" size={15}/></b></a>}</div>}
{id!=='overview'&&<footer>Fray developer documentation <span>{isGenerated?'Generated reference':'Preview / not verified API reference'}</span></footer>}</main>{id!=='overview'&&(doc.parent!=='development'||toc.length>0)&&<aside className="toc"><h3>On This Page</h3><nav>{toc.map((t,j)=><a key={t+':'+j} href={'#'+id+'/'+(t==='Reference entries'||t==='Core features'?'entries':t==='Fields and values'?'parameters':slug(t))}>{t}</a>)}</nav>
</aside>}</div>{search&&<div className="modal-backdrop" onClick={this.closeSearch}><section className="search-modal" role="dialog" aria-modal="true" aria-label="Search documentation" onClick={e=>e.stopPropagation()}><div className="search-field"><Icon name="search" size={21}/><input ref={el=>{this.searchInput=el;}} placeholder="Search pages, APIs and concepts..." value={query} onChange={e=>this.setState({query:e.target.value,selected:0})} onKeyDown={this.searchKey}/><button className="esc" onClick={this.closeSearch}>Esc</button></div><div className="search-results">{this.results().length===0?<p className="no-results">No matching documentation.</p>:this.results().map((d,j)=><button key={d.id} className={'result'+(selected===j?' selected':'')} onMouseEnter={()=>this.setState({selected:j})} onClick={()=>this.choose(d.id)}><Icon name={d.icon}/><span><b>{d.title}</b><small>{d.description}</small></span><Icon name="arrow" size={16}/></button>)}</div><div className="search-footer">↑ ↓ Navigate <span>↵ Open result</span></div></section></div>}</>}
}
