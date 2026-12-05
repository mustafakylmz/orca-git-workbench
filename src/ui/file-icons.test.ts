import { assert, test } from 'orca/testing'
import { fileBadge } from './file-icons.ts'

test("a file's icon follows its type, by name first, then by extension", () => {
  assert.equal(fileBadge('src/app.tsx')?.label, 'TS')
  assert.equal(fileBadge('scripts/build.MJS')?.label, 'JS')
  assert.equal(fileBadge('package.json')?.label, 'NPM')
  assert.equal(fileBadge('config/settings.json')?.label, '{}')
  assert.equal(fileBadge('docs/README.md')?.label, 'MD')
  assert.equal(fileBadge('Dockerfile')?.label, 'DK')
  assert.equal(fileBadge('.env.local')?.label, 'CFG')
  assert.equal(fileBadge('.gitignore')?.label, 'GIT')
  assert.equal(fileBadge('db/migrations/0195_fuar.sql')?.label, 'SQL')
  assert.equal(fileBadge('Makefile')?.label, 'CFG')
  // a type the set does not know is a plain file
  assert.equal(fileBadge('notes'), null)
  assert.equal(fileBadge('archive.xyz'), null)
  assert.equal(fileBadge('.bashrc'), null)
})

test('every badge reads on its own fill', () => {
  const paths = ['a.ts', 'a.js', 'a.json', 'a.md', 'a.css', 'a.html', 'a.py', 'a.go', 'a.rs', 'a.svg', 'a.png', 'a.yml']
  for (const path of paths) {
    const badge = fileBadge(path)!
    assert.ok(badge.label.length >= 1 && badge.label.length <= 3, path)
    assert.match(badge.bg, /^#[0-9a-f]{6}$/)
    assert.notEqual(badge.bg, badge.fg, path)
  }
})
