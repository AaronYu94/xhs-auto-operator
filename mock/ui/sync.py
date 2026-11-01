"""Embed workspace CSS in 7 pages and shared interaction states in all 8."""
from pathlib import Path
import re
root = Path(__file__).resolve().parent.parent
css = (root / 'ui/workspace.css').read_text()
count = 0
for page in root.glob('*.html'):
    text = page.read_text()
    text, replacements = re.subn(r'<!-- workspace:start -->.*?<!-- workspace:end -->', lambda _: '<!-- workspace:start -->\n<style>' + css + '</style>\n<!-- workspace:end -->', text, flags=re.S)
    if replacements != 1 and page.name != 'accounts.html':
        raise ValueError(f'Missing workspace marker: {page}')
    text = re.sub(r'\n<!-- interaction-states:start -->.*?<!-- interaction-states:end -->\n?', '', text, flags=re.S)
    states = '\n<!-- interaction-states:start -->\n<style>' + (root / 'ui/states.css').read_text() + '</style>\n<script>' + (root / 'ui/states.js').read_text() + '</script>\n<!-- interaction-states:end -->\n'
    text = text.replace('</body>', states + '</body>')
    page.write_text(text)
    count += 1
print(f'Synced shared control states into {count} pages and workspace CSS into 7 destinations.')
