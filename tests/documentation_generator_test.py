import importlib.util
import unittest
import xml.etree.ElementTree as ET
from pathlib import Path

path = Path(__file__).resolve().parents[1] / 'tools/docs/frontend/generate.py'
spec = importlib.util.spec_from_file_location('documentation_generator', path)
generator = importlib.util.module_from_spec(spec)
spec.loader.exec_module(generator)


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


if __name__ == '__main__':
    unittest.main()
