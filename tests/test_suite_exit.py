"""The suite's exit code (PRD 13): 0 when no check fails and every SKIP is an opener check (AC-63, AC-68)."""
import importlib.util
import os
import unittest

spec = importlib.util.spec_from_file_location("suite", os.path.join(os.path.dirname(__file__), "suite.py"))
suite = importlib.util.module_from_spec(spec)
spec.loader.exec_module(suite)

OPENER = "would open a real browser tab; set DOCS_BROWSER_SUITE_OPEN=1 to run it"


class ExitCode(unittest.TestCase):
    def test_all_pass_is_zero(self):
        self.assertEqual(suite.exit_code([("AC-01", "M1", "PASS", "")]), 0)

    def test_opener_skips_are_allowed(self):
        rows = [("AC-63", "M5", "SKIP", OPENER), ("AC-68", "M5", "SKIP", OPENER), ("AC-01", "M1", "PASS", "")]
        self.assertEqual(suite.exit_code(rows), 0)

    def test_other_skips_fail_the_run(self):
        rows = [("AC-63", "M5", "SKIP", "Chrome not found at /x"), ("AC-01", "M1", "PASS", "")]
        self.assertEqual(suite.exit_code(rows), 1, "no Chrome must not pass as skipped")
        self.assertEqual(suite.exit_code([("AC-03b", "M3", "SKIP", "node not found")]), 1)

    def test_a_different_id_with_the_opener_note_is_not_an_opener(self):
        self.assertEqual(suite.exit_code([("AC-10", "M3", "SKIP", OPENER)]), 1)

    def test_fail_and_todo_fail_the_run(self):
        self.assertEqual(suite.exit_code([("AC-01", "M1", "FAIL", "x")]), 1)
        self.assertEqual(suite.exit_code([("AC-01", "M1", "TODO", "x")]), 1)


if __name__ == "__main__":
    unittest.main()
