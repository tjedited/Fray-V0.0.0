import importlib.util
import tempfile
import unittest
import xml.etree.ElementTree as ET
from pathlib import Path

path = Path(__file__).resolve().parents[1] / 'tools/docs/frontend/generate.py'
spec = importlib.util.spec_from_file_location('documentation_generator', path)
generator = importlib.util.module_from_spec(spec)
spec.loader.exec_module(generator)


class ReferenceGuideTest(unittest.TestCase):
    def test_resolves_named_links_and_rejects_missing_or_ambiguous_targets(self):
        with tempfile.TemporaryDirectory() as directory:
            guide = Path(directory) / 'engine.md'
            guide.write_text('## Start\n\nOpen [the entry point](ref:main).')
            self.assertEqual(generator.reference_guide(guide, [{'title': 'main', 'id': 'entry'}]), [
                {'title': 'Start', 'body': 'Open [the entry point](#entry).', 'format': 'markdown'},
            ])
            for docs in ([], [{'title': 'main', 'id': 'one'}, {'title': 'main', 'id': 'two'}]):
                with self.assertRaises(ValueError):
                    generator.reference_guide(guide, docs)

class ExternalReferenceLinkTest(unittest.TestCase):
    def test_resolves_overload_links_with_signature_parentheses(self):
        docs = [
            {'id': 'int-overload', 'title': 'overloaded', 'signature': 'void overloaded (int)'},
            {'id': 'string-overload', 'title': 'overloaded', 'signature': 'void overloaded (const std::string &)'},
        ]
        value = 'Use [the string overload](ref:overloaded|void overloaded (const std::string &)).'

        self.assertEqual(generator.description_reference_parts(value, docs, 'fixture'), [
            {'text': 'Use '},
            {'text': 'the string overload', 'target': 'string-overload'},
            {'text': '.'},
        ])
        self.assertEqual(
            generator.resolve_reference_links(value, docs, 'fixture'),
            'Use [the string overload](#string-overload).',
        )

class CppExternalDocsTest(unittest.TestCase):
    def test_overlays_external_description_sections_and_parameter_details(self):
        with tempfile.TemporaryDirectory() as directory:
            references = Path(directory) / 'reference'
            source_docs = references / 'Engine' / 'main.cpp.json'
            source_docs.parent.mkdir(parents=True)
            source_docs.write_text('''{
              "symbols": [{
                "symbol": "main",
                "kind": "function",
                "signature": "F_err main (int argc)",
                "description": "External description for [Engine](ref:Engine).",
                "sections": [{
                  "title": "Return value",
                  "body": "External result; see [Engine](ref:Engine).",
                  "format": "markdown"
                }],
                "parameters": [{"name": "argc", "detail": "External argument details."}]
              }]
            }''')
            docs = [{
                'id': 'main', 'title': 'main', 'kind': 'C++ · function',
                'source': 'Engine/main.cpp:12', 'signature': 'F_err main (int argc)',
                'description': 'Source description.',
                'descriptionParts': [{'text': 'Source', 'target': 'old-target'}],
                'sections': [{'title': 'Details', 'body': 'Source details.'}],
                'parameters': [{'name': 'argc', 'type': 'int', 'detail': 'Source argument.'}],
            }, {
                'id': 'engine', 'title': 'Engine', 'kind': 'C++ · namespace',
                'source': 'Engine/main.cpp',
            }]

            generator.apply_cpp_reference_docs(docs, references)

            self.assertEqual(docs[0]['description'], 'External description for Engine.')
            self.assertEqual(docs[0]['descriptionParts'], [
                {'text': 'External description for '},
                {'text': 'Engine', 'target': 'engine'},
                {'text': '.'},
            ])
            self.assertEqual(docs[0]['sections'], [{
                'title': 'Return value',
                'body': 'External result; see [Engine](#engine).',
                'format': 'markdown',
            }])
            self.assertEqual(docs[0]['parameters'][0]['detail'], 'External argument details.')

    def test_requires_a_unique_symbol_match_and_valid_parameter_names(self):
        with tempfile.TemporaryDirectory() as directory:
            references = Path(directory) / 'reference'
            source_docs = references / 'Engine' / 'main.cpp.json'
            source_docs.parent.mkdir(parents=True)
            source_docs.write_text('''{
              "symbols": [{
                "symbol": "main",
                "kind": "function",
                "description": "External description."
              }]
            }''')
            docs = [
                {'id': 'main-int', 'title': 'main', 'kind': 'C++ · function',
                 'source': 'Engine/main.cpp:12', 'signature': 'main (int)'},
                {'id': 'main-char', 'title': 'main', 'kind': 'C++ · function',
                 'source': 'Engine/main.cpp:18', 'signature': 'main (char**)'},
            ]

            with self.assertRaisesRegex(ValueError, 'ambiguous'):
                generator.apply_cpp_reference_docs(docs, references)

            source_docs.write_text('''{
              "symbols": [{
                "symbol": "main",
                "kind": "function",
                "signature": "main (int)",
                "parameters": [{"name": "missing", "detail": "Not a parameter."}]
              }]
            }''')
            with self.assertRaisesRegex(ValueError, 'no parameter missing'):
                generator.apply_cpp_reference_docs(docs, references)

class CppDetailSectionsTest(unittest.TestCase):
    def test_keeps_narrative_and_return_without_repeating_parameters(self):
        detail = ET.fromstring('''<detaileddescription>
          <para>Use only on a complete frame.
            <parameterlist kind="param">
              <parameteritem><parameternamelist><parametername>frame</parametername></parameternamelist>
                <parameterdescription><para>A complete frame.</para></parameterdescription></parameteritem>
            </parameterlist>
            <simplesect kind="return"><para>Whether parsing succeeded.</para></simplesect>
            Keep the frame alive.
          </para>
          <para><simplesect kind="warning"><para>Not thread-safe.</para></simplesect></para>
        </detaileddescription>''')
        self.assertEqual(generator.cpp_detail_sections(detail, {'frame'}), [
            {'title': 'Details', 'body': 'Use only on a complete frame. Keep the frame alive.\n\nNot thread-safe.'},
            {'title': 'Return value', 'body': 'Whether parsing succeeded.'},
        ])

    def test_preserves_parameters_not_shown_in_the_table(self):
        detail = ET.fromstring('''<detaileddescription><para>
          <parameterlist kind="param">
            <parameteritem><parameternamelist><parametername>missing</parametername></parameternamelist>
              <parameterdescription><para>Important information.</para></parameterdescription></parameteritem>
          </parameterlist>
        </para></detaileddescription>''')
        sections = generator.cpp_detail_sections(detail, set())
        self.assertEqual(sections, [{'title': 'Details', 'body': 'missing Important information.'}])

    def test_promotes_only_standalone_prose_when_brief_is_missing(self):
        detail = ET.fromstring('<detaileddescription><para>See <ref refid="target" kindref="compound">Target</ref>.</para></detaileddescription>')
        sections = generator.cpp_detail_sections(detail, set())
        brief = generator.cpp_brief(None, detail, sections)
        self.assertEqual(generator.description(brief), 'See Target.')
        self.assertEqual(sections, [])
        target = generator.stable('cpp', 'target')
        self.assertEqual(generator.description_parts(brief, {target}), [
            {'text': 'See '}, {'text': 'Target', 'target': target}, {'text': '.'},
        ])

        warning = ET.fromstring('<detaileddescription><para><simplesect kind="warning"><para>Take care.</para></simplesect></para></detaileddescription>')
        sections = generator.cpp_detail_sections(warning, set())
        self.assertIsNone(generator.cpp_brief(None, warning, sections))
        self.assertEqual(sections, [{'title': 'Details', 'body': 'Take care.'}])


class CppTypePartsTest(unittest.TestCase):
    def test_resolves_doxygen_types_and_standard_types_without_losing_text(self):
        alias = generator.stable('cpp-member', 'alias-id')
        typ = ET.fromstring('<type>const <ref refid="alias-id" kindref="member">F_long</ref> * size_t</type>')
        parts = generator.cpp_type_parts(typ, {alias})
        self.assertEqual(''.join(part['text'] for part in parts), generator.text(typ))
        self.assertEqual(next(part for part in parts if part['text'] == 'F_long')['target'], alias)
        size = next(part for part in parts if part['text'] == 'size_t')
        self.assertIn('sizeof', size['definition'])
        self.assertNotIn('target', size)

    def test_only_type_positions_become_signature_targets(self):
        definition = 'F_long fray::F_long'
        signature = definition + ' (size_t size_t_value)'
        alias = generator.stable('cpp-member', 'alias-id')
        returns = [{'text': 'F_long', 'target': alias}]
        parameters = [{'type': 'size_t', 'typeParts': [{'text': 'size_t', 'definition': 'size type'}]}]
        parts = generator.cpp_signature_parts(signature, definition, returns, parameters)
        self.assertEqual(''.join(part['text'] for part in parts), signature)
        self.assertEqual([part['text'] for part in parts if part.get('target') or part.get('definition')],
                         ['F_long', 'size_t'])
        self.assertIn('fray::F_long', next(part['text'] for part in parts if 'fray::' in part['text']))

    def test_unqualified_protobuf_fallback_is_limited_to_message_header(self):
        header = generator.stable('proto', 'Header')
        typ = ET.fromstring('<type>const Header &amp;</type>')
        self.assertEqual(generator.cpp_type_parts(typ, {header}), [])
        parts = generator.cpp_type_parts(typ, {header}, message_proto=True)
        self.assertEqual(next(part for part in parts if part['text'] == 'Header')['target'], header)
        self.assertEqual(''.join(part['text'] for part in parts), generator.text(typ))


class ProtoTypePartsTest(unittest.TestCase):
    def test_links_types_and_explains_scalars_and_modifiers_without_changing_text(self):
        declarations = {'Header', 'ProcessKind'}
        for text, token in [('repeated Header · 1', 'Header'), ('optional string · 2 · oneof choice', 'string'),
                            ('ProcessKind · 3', 'ProcessKind'), ('enum · 4', 'enum')]:
            parts = generator.proto_type_parts(text, declarations)
            self.assertEqual(''.join(part['text'] for part in parts), text)
            item = next(part for part in parts if part['text'] == token)
            if token in declarations:
                self.assertEqual(item['target'], generator.stable('proto', token))
            else:
                self.assertTrue(item['definition'])
        self.assertEqual(generator.proto_type_parts('Unknown · 1', declarations), [])

    def test_attaches_type_parts_to_protocol_rows(self):
        portal = generator.Portal()
        portal.group('protocol', 'Protocol', 'network', 'Protocol reference.')
        portal.proto([
            {'name': 'First', 'kind': 'message', 'members': [
                {'name': 'items', 'type': 'repeated Later', 'number': '1'},
                {'name': 'value', 'type': 'uint64', 'number': '2'},
            ]},
            {'name': 'Later', 'kind': 'enum', 'members': [
                {'name': 'ZERO', 'type': '', 'number': '0'},
            ]},
        ])
        first = portal.by_id[generator.stable('proto', 'First')]
        self.assertEqual(next(p for p in first['parameters'][0]['typeParts'] if p['text'] == 'Later')['target'],
                         generator.stable('proto', 'Later'))
        self.assertIn('64-bit', first['parameters'][1]['typeParts'][0]['definition'])


class CppFileLinksTest(unittest.TestCase):
    def test_links_nested_types_and_aliases_to_their_owners_and_header(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / 'index.xml').write_text('''<doxygenindex>
              <compound refid="owner"/><compound refid="state"/><compound refid="header"/>
              <compound refid="other"/>
            </doxygenindex>''')
            (root / 'owner.xml').write_text('''<doxygen><compounddef id="owner" kind="class">
              <compoundname>Owner</compoundname><innerclass refid="state">Owner::State</innerclass>
              <location file="Engine/owner.hpp"/><sectiondef>
                <memberdef id="alias" kind="typedef"><qualifiedname>Owner::Id</qualifiedname>
                  <definition>using Owner::Id = int</definition><location file="Engine/owner.hpp" line="5"/>
                </memberdef>
              </sectiondef>
            </compounddef></doxygen>''')
            (root / 'state.xml').write_text('''<doxygen><compounddef id="state" kind="struct">
              <compoundname>Owner::State</compoundname><location file="Engine/owner.hpp"/>
            </compounddef></doxygen>''')
            (root / 'header.xml').write_text('''<doxygen><compounddef id="header" kind="file">
              <compoundname>owner.hpp</compoundname><location file="Engine/owner.hpp"/>
              <innerclass refid="owner">Owner</innerclass><innerclass refid="state">Owner::State</innerclass>
              <innerclass refid="missing">Missing</innerclass>
            </compounddef></doxygen>''')
            (root / 'other.xml').write_text('''<doxygen><compounddef id="other" kind="file">
              <compoundname>other.hpp</compoundname><location file="Engine/other.hpp"/>
              <innerclass refid="owner">Owner</innerclass>
            </compounddef></doxygen>''')
            portal = generator.Portal()
            portal.group('engine', 'Engine', 'cpu', 'Engine')
            portal.cpp(root)
            owner = portal.by_id[generator.stable('cpp', 'owner')]
            state = portal.by_id[generator.stable('cpp', 'state')]
            alias = portal.by_id[generator.stable('cpp-member', 'alias')]
            header = portal.by_id[generator.stable('cpp', 'header')]
            other = portal.by_id[generator.stable('cpp', 'other')]
            self.assertEqual(state['parent'], owner['id'])
            self.assertIn(state['id'], owner['links'])
            self.assertNotIn(state['id'], portal.by_id['engine']['links'])
            self.assertTrue({owner['id'], state['id'], alias['id']}.issubset(header['links']))
            self.assertNotIn(owner['id'], other.get('links', []))
            self.assertEqual(alias['parent'], owner['id'])

    def test_links_declaration_and_definition_files_without_duplicate_pages(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / 'index.xml').write_text('''<doxygenindex>
              <compound refid="manager"/><compound refid="declaration"/>
              <compound refid="definition"/><compound refid="forward"/>
            </doxygenindex>''')
            member = '''<memberdef id="method" kind="function"><qualifiedname>Manager::run</qualifiedname>
              <definition>void Manager::run</definition><argsstring>()</argsstring>
              <location file="Engine/declaration.hpp" declfile="Engine/forward.hpp"
                        bodyfile="Engine/definition.hpp" line="4"/>
            </memberdef>'''
            (root / 'manager.xml').write_text(f'''<doxygen><compounddef id="manager" kind="class">
              <compoundname>Manager</compoundname><sectiondef>{member}</sectiondef>
            </compounddef></doxygen>''')
            for name in ('declaration', 'definition', 'forward'):
                duplicate = f'<sectiondef>{member}</sectiondef>' if name == 'definition' else ''
                (root / f'{name}.xml').write_text(f'''<doxygen><compounddef id="{name}" kind="file">
                  <compoundname>{name}.hpp</compoundname><location file="Engine/{name}.hpp"/>
                  {duplicate}
                </compounddef></doxygen>''')
            portal = generator.Portal()
            portal.group('engine', 'Engine', 'cpu', 'Engine')
            portal.cpp(root)
            method_id = generator.stable('cpp-member', 'method')
            for name in ('declaration', 'definition', 'forward'):
                links = portal.by_id[generator.stable('cpp', name)]['links']
                self.assertEqual(links.count(method_id), 1)
            self.assertEqual(sum(doc['id'] == method_id for doc in portal.docs), 1)
            self.assertEqual(portal.by_id[method_id]['source'], 'Engine/declaration.hpp:4')


class ConsolidatedMembersTest(unittest.TestCase):
    def test_only_selected_members_move_and_keep_their_documentation(self):
        portal = generator.Portal()
        portal.group('engine', 'Engine', 'cpu', 'Engine')
        portal.group('main', 'Main', 'code', 'Main')
        portal.add('struct', 'Record', parent='engine', kind='C++ · struct')
        portal.add('class', 'Manager', parent='engine', kind='C++ · class')
        portal.add('namespace', 'space', parent='engine', kind='C++ · namespace')
        portal.add('interface', 'Options', parent='main', kind='TypeScript · Interface')
        portal.add('tsclass', 'Service', parent='main', kind='TypeScript · Class')
        portal.add('field', 'Record::field', parent='struct', kind='C++ · variable',
                   desc='Field description', signature='int Record::field',
                   sections=[generator.section('Details', 'Important detail')], source='record.hpp:4',
                   legacy='cpp/record.html#field', descriptionParts=[{'text': 'Field description'}])
        portal.add('classfield', 'Manager::state', parent='class', kind='C++ · variable')
        portal.add('property', 'Options / mode', parent='interface', kind='TypeScript · Property')
        portal.add('global', 'space::value', parent='namespace', kind='C++ · variable')
        portal.add('classproperty', 'Service / property', parent='tsclass', kind='TypeScript · Property')
        portal.add('method', 'Manager::run', parent='class', kind='C++ · function')

        portal.consolidate_members()

        self.assertNotIn('field', portal.by_id)
        member = portal.by_id['struct']['members'][0]
        self.assertEqual(member['id'], 'field')
        self.assertEqual(member['description'], 'Field description')
        self.assertEqual(member['signature'], 'int Record::field')
        self.assertEqual(member['sections'][0]['body'], 'Important detail')
        self.assertEqual(member['source'], 'record.hpp:4')
        self.assertEqual(member['legacy'], 'cpp/record.html#field')
        self.assertEqual(member['descriptionParts'], [{'text': 'Field description'}])
        self.assertNotIn('field', portal.by_id['struct']['links'])
        self.assertEqual(portal.by_id['class']['members'][0]['id'], 'classfield')
        self.assertEqual(portal.by_id['interface']['members'][0]['id'], 'property')
        self.assertTrue({'global', 'classproperty', 'method'}.issubset(portal.by_id))

    def test_main_class_properties_are_consolidated_without_changing_other_classes(self):
        portal = generator.Portal()
        portal.group('main', 'Main', 'code', 'Main')
        portal.add('manager', 'main/example / Manager', parent='main', kind='TypeScript · Class')
        portal.add('field', 'main/example / Manager / state', parent='manager',
                   kind='TypeScript · Property', desc='Private state.')
        portal.consolidate_members()
        self.assertNotIn('field', portal.by_id)
        self.assertEqual(portal.by_id['manager']['members'][0]['description'], 'Private state.')

    def test_private_members_are_limited_to_main(self):
        portal = generator.Portal()
        portal.group('main', 'Main', 'code', 'Main')
        portal.group('renderer', 'Renderer', 'code', 'Renderer')
        portal.typescript({'children': [
            {'id': 1, 'name': 'main/example', 'kind': 2, 'children': [
                {'id': 2, 'name': 'hidden', 'kind': 2048, 'flags': {'isPrivate': True}}]},
            {'id': 3, 'name': 'renderer/example', 'kind': 2, 'children': [
                {'id': 4, 'name': 'hidden', 'kind': 2048, 'flags': {'isPrivate': True}}]},
        ]})
        titles = {doc['title'] for doc in portal.docs}
        self.assertIn('main/example / hidden', titles)
        self.assertNotIn('renderer/example / hidden', titles)


class TypeScriptReferencesTest(unittest.TestCase):
    def test_type_definitions_keep_nested_types_and_signature_positions(self):
        worker = {'packageName': '@types/node', 'packagePath': 'worker_threads.d.ts', 'qualifiedName': 'Worker'}
        external = {'{"packageName":"@types/node","packagePath":"worker_threads.d.ts","qualifiedName":"Worker"}':
                    'class Worker'}
        typ = {'type': 'union', 'types': [
            {'type': 'array', 'elementType': {'type': 'reference', 'name': 'Worker', 'target': worker}},
            {'type': 'intrinsic', 'name': 'undefined'},
        ]}
        parts = generator.ts_type_parts(typ, {}, external)
        self.assertEqual(''.join(piece['text'] for piece in parts), generator.ts_type(typ))
        self.assertEqual(next(piece for piece in parts if piece['text'] == 'Worker')['declaration'], 'class Worker')
        self.assertIn('definition', next(piece for piece in parts if piece['text'] == 'undefined'))
        self.assertEqual(generator.ts_type_parts({'type': 'reference', 'name': 'Worker',
                                                 'target': {'packageName': 'unrelated'}}, {}, external), [])
        local = generator.ts_type_parts({'type': 'reference', 'name': 'Entry', 'target': 7}, {7: 'entry'}, {})
        self.assertEqual(local, [{'text': 'Entry', 'target': 'entry'}])
        param = {'name': 'string', 'type': 'string', 'typeParts': generator.ts_type_parts(
            {'type': 'intrinsic', 'name': 'string'}, {}, {})}
        signature = 'run(string: string): Entry'
        signature_parts = generator.ts_signature_parts(signature, [param], local)
        self.assertEqual(''.join(piece['text'] for piece in signature_parts), signature)
        self.assertEqual([piece['text'] for piece in signature_parts if len(piece) > 1], ['string', 'Entry'])
        self.assertEqual(signature_parts[0]['text'], 'run(string: ')

    def test_links_forward_references_and_consolidated_properties(self):
        portal = generator.Portal()
        portal.group('main', 'Main', 'code', 'Main')
        summary = [
            {'kind': 'text', 'text': '  See '},
            {'kind': 'inline-tag', 'tag': '@link', 'text': 'mode', 'target': 4},
            {'kind': 'text', 'text': ' and '},
            {'kind': 'inline-tag', 'tag': '@link', 'text': 'external', 'target': {'packageName': 'node'}},
            {'kind': 'text', 'text': '.  '},
        ]
        portal.typescript({'children': [{
            'id': 1, 'name': 'main/example', 'kind': 2, 'comment': {'summary': summary},
            'children': [{'id': 3, 'name': 'Options', 'kind': 256, 'children': [
                {'id': 4, 'name': 'mode', 'kind': 1024, 'comment': {'summary': [
                    {'kind': 'text', 'text': 'Operating mode.'},
                ]}},
            ]}],
        }]})
        module = next(doc for doc in portal.docs if doc['title'] == 'main/example')
        interface = next(doc for doc in portal.docs if doc['title'] == 'main/example / Options')
        member = next(doc for doc in portal.docs if doc['title'] == 'main/example / Options / mode')
        portal.consolidate_members()
        self.assertEqual(module['description'], 'See mode and external.')
        self.assertEqual(''.join(piece['text'] for piece in module['descriptionParts']), module['description'])
        self.assertEqual(next(piece for piece in module['descriptionParts'] if piece['text'] == 'mode')['target'],
                         interface['id'] + '/' + member['id'])
        self.assertNotIn('target', next(piece for piece in module['descriptionParts'] if piece['text'] == 'external'))

    def test_implicit_constructor_and_signature_details(self):
        portal = generator.Portal()
        portal.group('main', 'Main', 'code', 'Main')
        portal.typescript({'children': [{
            'id': 1, 'name': 'main/example', 'kind': 2, 'children': [{
                'id': 2, 'name': 'Manager', 'kind': 128,
                'comment': {'summary': [{'kind': 'text', 'text': 'Starts with an empty registry.'}]}, 'children': [
                    {'id': 3, 'name': 'constructor', 'kind': 512, 'signatures': [{'id': 4}]},
                    {'id': 5, 'name': 'run', 'kind': 2048, 'signatures': [{
                        'id': 6, 'comment': {'summary': [{'kind': 'text', 'text': 'Runs work.'}],
                            'blockTags': [
                                {'tag': '@returns', 'content': [{'kind': 'text', 'text': 'The result.'}]},
                                {'tag': '@throws', 'content': [{'kind': 'text', 'text': 'On failure.'}]},
                            ]},
                    }]},
                ],
            }],
        }]})
        constructor = next(doc for doc in portal.docs if doc.get('kind') == 'TypeScript · Constructor')
        method = next(doc for doc in portal.docs if doc['title'].endswith(' / run'))
        self.assertIn('implicit default constructor', constructor['description'])
        self.assertIn('Starts with an empty registry.', constructor['description'])
        self.assertEqual(method['description'], 'Runs work.')
        self.assertEqual(method['sections'], [
            {'title': 'Return value', 'body': 'The result.'},
            {'title': 'Throws', 'body': 'On failure.'},
        ])


if __name__ == '__main__':
    unittest.main()
