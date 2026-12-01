#!/usr/bin/env python3
# Dart Scorator - Your darts night, on the big screen.
# Copyright (C) 2026 Mike Schneider
#
# This program is free software: you can redistribute it and/or modify
# it under the terms of the GNU General Public License as published by
# the Free Software Foundation, either version 3 of the License, or
# (at your option) any later version.
#
# This program is distributed in the hope that it will be useful,
# but WITHOUT ANY WARRANTY; without even the implied warranty of
# MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
# GNU General Public License for more details.
#
# You should have received a copy of the GNU General Public License
# along with this program.  If not, see <https://www.gnu.org/licenses/>.

"""Build the checked-in Help page from docs/playing.md; no app runtime dependency."""
import argparse
import html
import re
from pathlib import Path, PurePosixPath
from urllib.parse import urlsplit

import markdown

ROOT = Path(__file__).resolve().parents[1]


def app_link(match):
    attr, url = match.groups()
    parts = urlsplit(html.unescape(url))
    if parts.scheme or parts.netloc or not parts.path:
        return match.group(0)
    if parts.path == 'playing.md':
        target = 'help.html' + ('#' + parts.fragment if parts.fragment else '')
    elif parts.path.endswith('.md'):
        # These are maintainer/GitHub documents, separate from the player guide.
        path = PurePosixPath('docs') / parts.path
        segments = []
        for part in path.parts:
            if part == '..':
                segments.pop()
            else:
                segments.append(part)
        target = 'https://github.com/MMSchneider/dartscorator/blob/main/' + '/'.join(segments)
        if parts.fragment:
            target += '#' + parts.fragment
    else:
        target = 'docs/' + url
    return f'{attr}="{html.escape(target, quote=True)}"'


def render():
    md = markdown.Markdown(extensions=['tables', 'fenced_code', 'toc'], extension_configs={'toc': {'toc_depth': '2-2'}})
    body = md.convert((ROOT / 'docs/playing.md').read_text(encoding='utf-8'))
    body = re.sub(r'(href|src)="([^"]+)"', app_link, body)
    # Local pictures load without a CDN and retain useful alternative text.
    body = body.replace('<img ', '<img loading="lazy" decoding="async" ')
    template = (ROOT / 'scripts/help-template.html').read_text(encoding='utf-8')
    return template.replace('{{TOC}}', md.toc).replace('{{CONTENT}}', body)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true', help='fail if help.html needs regeneration')
    args = parser.parse_args()
    output = ROOT / 'help.html'
    expected = render()
    if args.check:
        if not output.exists() or output.read_text(encoding='utf-8') != expected:
            raise SystemExit('help.html is out of date; run scripts/build-help.py')
        print('help.html matches docs/playing.md')
    else:
        output.write_text(expected, encoding='utf-8', newline='\n')
        print('Built help.html from docs/playing.md')
