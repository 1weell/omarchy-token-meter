from pathlib import Path
import shutil
import subprocess
import unittest


MODULE = Path(__file__).resolve().parents[1] / "web" / "refresh.mjs"


@unittest.skipUnless(shutil.which("node"), "Node.js not available")
class AutoRefreshTests(unittest.TestCase):
    def test_pauses_for_any_focused_input_select_or_textarea(self):
        script = f'''import {{ shouldPauseAutoRefresh }} from "{MODULE.as_uri()}";
for (const tagName of ["INPUT", "SELECT", "TEXTAREA"]) {{
  if (!shouldPauseAutoRefresh({{tagName}})) process.exit(1);
}}
if (shouldPauseAutoRefresh({{tagName: "INPUT", type: "checkbox"}})) process.exit(4);
if (shouldPauseAutoRefresh({{tagName: "BUTTON"}})) process.exit(2);
if (shouldPauseAutoRefresh(null)) process.exit(3);
'''
        subprocess.run(["node", "--input-type=module", "-e", script], check=True, capture_output=True, text=True)


if __name__ == "__main__":
    unittest.main()
