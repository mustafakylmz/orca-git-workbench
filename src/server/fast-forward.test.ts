import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { assert, test } from 'orca/testing'
import { run } from './exec.ts'
import { blockedBetween, fastForward, parseRawDiff, submoduleSwaps } from './fast-forward.ts'

const WINDOWS = process.platform === 'win32'

type Files = Record<string, string | null>

/**
 * A throwaway repository on `main` at `base`, and a commit ahead of it that makes `next`. Both are
 * committed byte for byte; the checkout then follows `config`.
 */
async function ahead(base: Files, next: Files, config: Record<string, string> = {}) {
  const root = await mkdtemp(join(tmpdir(), 'orca-gw-ff-'))
  const dir = join(root, 'repo')
  await mkdir(dir)
  const git = (...args: string[]) => run('git', ['-C', dir, ...args]).then((out) => out.trim())
  const put = async (files: Files) => {
    for (const [path, text] of Object.entries(files)) if (text === null) await git('rm', '-q', path)
    for (const [path, text] of Object.entries(files)) {
      if (text === null) continue
      await mkdir(dirname(join(dir, path)), { recursive: true })
      await writeFile(join(dir, path), text)
      // a name that differs only in case is another file to the index, whatever the disk says
      const blob = await git('hash-object', '-w', '--no-filters', path)
      await git('-c', 'core.ignorecase=false', 'update-index', '--add', '--cacheinfo', `100644,${blob},${path}`)
    }
  }
  await git('init', '-q', '-b', 'main')
  const settings = { 'user.name': 'Test', 'user.email': 'test@example.com', 'core.autocrlf': 'false' }
  for (const [key, value] of Object.entries(settings)) await git('config', key, value)
  await put(base)
  await git('commit', '-q', '-m', 'base')
  const from = await git('rev-parse', 'HEAD')
  await put(next)
  await git('commit', '-q', '-m', 'next')
  const to = await git('rev-parse', 'HEAD')
  for (const [key, value] of Object.entries(config)) await git('config', key, value)
  // checked out afresh, so the disk holds what this configuration writes
  await git('update-ref', 'refs/heads/main', from)
  for (const name of await readdir(dir)) if (name !== '.git') await rm(join(dir, name), { recursive: true })
  await git('read-tree', from)
  await git('checkout-index', '-a', '-f')
  // written a while ago, as most files are: Git then goes by their times and reads none of them
  const then = Date.now() / 1000 - 60
  for (const path of (await git('ls-files', '-z')).split('\0').filter(Boolean))
    await utimes(join(dir, path), then, then)
  await git('update-index', '-q', '--refresh')
  assert.equal(await git('status', '--porcelain'), '')
  return { root, dir, git, from, to }
}

type Repo = Awaited<ReturnType<typeof ahead>>

/** Everything that must be as it was: the branch, the index, and every name and byte on disk. */
async function snapshot({ dir, git }: Repo) {
  const files: Record<string, string> = {}
  const walk = async (at: string) => {
    for (const entry of await readdir(join(dir, at), { withFileTypes: true })) {
      const path = at ? `${at}/${entry.name}` : entry.name
      if (path === '.git') continue
      if (entry.isDirectory()) {
        files[`${path}/`] = ''
        await walk(path)
      } else files[path] = await readFile(join(dir, path), 'latin1')
    }
  }
  await walk('')
  const status = await git('status', '--porcelain=v1', '--untracked-files=all')
  return { head: await git('rev-parse', 'HEAD'), index: await git('ls-files', '--stage'), status, files }
}

const posix = (path: string) => path.replace(/\\/g, '/')
const BOOM = { '.gitattributes': '*.bin filter=boom\n' }

/**
 * Makes `*.bin` files fail to write once, as Git LFS does when it cannot download one: at the first
 * try, which the rehearsal makes, or only `during` the merge itself, after running `meanwhile` there.
 */
async function failing({ root, git }: Repo, during: boolean, meanwhile = '', end = 'exit 1') {
  const done = posix(join(root, 'filter-done'))
  const script = join(root, 'filter.sh')
  // a filter runs in the folder it writes to: the repository, or the rehearsal's scratch folder
  const lines = [
    '#!/bin/sh',
    `if [ ! -f "${done}" ]${during ? ' && [ -d .git ]' : ''}; then`,
    `touch "${done}"`,
    meanwhile,
    end,
    'fi',
    'cat'
  ]
  await writeFile(script, lines.join('\n'))
  await git('config', 'filter.boom.clean', 'cat')
  await git('config', 'filter.boom.smudge', `sh "${posix(script)}"`)
  await git('config', 'filter.boom.required', 'true')
}

/** A hook that refuses to move main: whenever asked, or only once the merge has written b.txt. */
async function refusing({ dir }: Repo, during: boolean, meanwhile = '') {
  const hook = join(dir, '.git', 'hooks', 'reference-transaction')
  await mkdir(dirname(hook), { recursive: true })
  const lines = [
    '#!/bin/sh',
    '[ "$1" = prepared ] && grep -q refs/heads/main || exit 0',
    during ? `grep -q v2 "${posix(join(dir, 'b.txt'))}" || exit 0` : '',
    meanwhile,
    'exit 1'
  ]
  await writeFile(hook, lines.join('\n'))
  await chmod(hook, 0o755)
}

const message = (error: unknown) => (error as Error).message
const fails = async (repo: Repo, saying: RegExp) => {
  let said = ''
  await assert.rejects(fastForward(repo.dir, repo.from, repo.to), (error) => saying.test((said = message(error))))
  return said
}

/** Fails at the rehearsal, then in the merge itself: either way the folder must be exactly as it was. */
async function unharmed(make: () => Promise<Repo>, stop: (repo: Repo, during: boolean) => Promise<void>) {
  for (const during of [false, true]) {
    const repo = await make()
    await stop(repo, during)
    const before = await snapshot(repo)
    const said = await fails(repo, /./)
    assert.deepEqual(await snapshot(repo), before)
    assert.equal(/^Nothing was changed, because Git would have stopped/.test(said), !during, said)
    assert.ok(!said.includes('left as they are now'), said)
    // and once nothing stands in the way any more, it goes through
    await fastForward(repo.dir, repo.from, repo.to)
    assert.deepEqual([await repo.git('rev-parse', 'HEAD'), await repo.git('status', '--porcelain')], [repo.to, ''])
  }
}

test('with core.autocrlf=true every file comes back byte for byte, whatever line endings either side has', async () => {
  await unharmed(
    async () => {
      const repo = await ahead(
        { 'a_crlf.txt': 'old\n', 'b_lf.txt': 'one\ntwo\n', 'c_mixed.txt': 'x\r\ny\r\n', 'm.bin': 'v1\n' },
        {
          ...BOOM,
          'a_crlf.txt': 'line1\r\nline2\r\n',
          'b_lf.txt': 'one\n2\n',
          'c_mixed.txt': 'x\ny\n',
          'd_new.txt': 'n\r\n',
          'm.bin': 'v2\n'
        },
        { 'core.autocrlf': 'true' }
      )
      assert.equal(await readFile(join(repo.dir, 'b_lf.txt'), 'utf8'), 'one\r\ntwo\r\n')
      // an agent wrote this one with LF: to Git it is unchanged, and LF it stays
      await writeFile(join(repo.dir, 'b_lf.txt'), 'one\ntwo\n')
      await repo.git('-c', 'core.safecrlf=false', 'add', 'b_lf.txt')
      assert.equal(await repo.git('status', '--porcelain'), '')
      return repo
    },
    (repo, during) => failing(repo, during)
  )
})

test('a file or folder renamed only in case is never lost', async () => {
  await unharmed(
    () =>
      ahead(
        { 'A_Readme.md': 'same\n', 'B_Notes.md': 'old\n', 'Docs/guide.md': 'g\n', 'm.bin': 'v1\n', 'Z_Last.md': 'z\n' },
        {
          ...BOOM,
          'A_Readme.md': null,
          'a_readme.md': 'same\n',
          'B_Notes.md': null,
          'b_notes.md': 'new\n',
          'Docs/guide.md': null,
          'docs/guide.md': 'g\n',
          'm.bin': 'v2\n',
          'Z_Last.md': null,
          'z_last.md': 'z\n'
        }
      ),
    (repo, during) => failing(repo, during)
  )
})

test('a file that becomes a folder, and a folder that becomes a file, come back as they were', async () => {
  await unharmed(
    () =>
      ahead(
        { foo: 'old foo\n', 'bar/in/one.txt': '1\n', 'bar/two.txt': '2\n', 'm.bin': 'v1\n' },
        {
          ...BOOM,
          foo: null,
          'foo/deep/bar.txt': 'new\n',
          'bar/in/one.txt': null,
          'bar/two.txt': null,
          bar: 'now a file\n',
          'm.bin': 'v2\n'
        }
      ),
    (repo, during) => failing(repo, during)
  )
})

test('a staged edit that equals the incoming version stays staged when a hook stops the merge', async () => {
  for (const during of [false, true]) {
    const repo = await ahead(
      { 'a.txt': 'v1\n', 'b.txt': 'v1\n', 'gone.txt': 'g\n' },
      { 'a.txt': 'v2\n', 'b.txt': 'v2\n', 'gone.txt': null, 'new/c.txt': 'c\n' }
    )
    await writeFile(join(repo.dir, 'a.txt'), 'v2\n')
    await repo.git('add', 'a.txt')
    await writeFile(join(repo.dir, 'loose.txt'), 'mine\n')
    await refusing(repo, during)
    const before = await snapshot(repo)
    const written = (await stat(join(repo.dir, 'b.txt'))).mtimeMs
    assert.equal(before.status, 'M  a.txt\n?? loose.txt')
    const said = await fails(repo, /reference-transaction hook/)
    assert.deepEqual(await snapshot(repo), before)
    assert.ok(!said.includes('left as they are now'), said)
    // a file put back does not look freshly written
    assert.ok(Math.abs((await stat(join(repo.dir, 'b.txt'))).mtimeMs - written) < 1)
  }
})

test('an edit made while the merge runs is kept and named, and every other file goes back', async () => {
  const base = { 'a.txt': 'v1\n', 'b.txt': 'v1\n', 'c.txt': 'v1\n', 'gone.txt': 'g\n', 'm.bin': 'v1\n' }
  const next = {
    ...BOOM,
    'a.txt': 'v2\n',
    'b.txt': 'v2\n',
    'c.txt': 'v2\n',
    'gone.txt': null,
    'new/d.txt': 'd\n',
    'm.bin': 'v2\n'
  }
  for (const stop of [failing, refusing]) {
    const repo = await ahead(base, next)
    const at = (path: string) => `"${posix(join(repo.dir, path))}"`
    // a file Git had just written, one it had just deleted, and a new one in the folder it had just made
    const agent = [
      `printf 'AGENT\\n' > ${at('a.txt')}`,
      `printf 'AGENT\\n' > ${at('gone.txt')}`,
      `mkdir -p ${at('new')}; printf 'AGENT\\n' > ${at('new/extra.txt')}`
    ].join('\n')
    if (stop === failing) await failing(repo, true, agent)
    else {
      await failing(repo, true, '', 'cat; exit 0')
      await refusing(repo, true, agent)
    }
    const said = await fails(repo, /./)
    const text = (path: string) => readFile(join(repo.dir, path), 'utf8')
    for (const path of ['a.txt', 'gone.txt', 'new/extra.txt']) assert.equal(await text(path), 'AGENT\n')
    for (const path of ['b.txt', 'c.txt', 'm.bin']) assert.equal(await text(path), 'v1\n')
    assert.equal(existsSync(join(repo.dir, 'new/d.txt')), false)
    // nothing of the merge is left staged: what shows is the agent's work alone
    assert.deepEqual(
      (await repo.git('status', '--porcelain', '--untracked-files=all')).split('\n').map((line) => line.trim()),
      ['M a.txt', 'M gone.txt', '?? new/extra.txt']
    )
    assert.equal(await repo.git('rev-parse', 'HEAD'), repo.from)
    assert.ok(/left as they are now.*: a\.txt, gone\.txt\./.test(said), said)
  }
})

/** Holds a file as a Windows program can: nobody else may open, replace or delete it. */
async function holding(file: string): Promise<() => Promise<void>> {
  const script = `$f=[IO.File]::Open('${file.replace(/'/g, "''")}','Open','ReadWrite','None');Write-Output held;Start-Sleep 60`
  const held = spawn('powershell', ['-NoProfile', '-Command', script])
  await new Promise<void>((resolve, reject) => {
    held.stdout.once('data', () => resolve())
    held.once('error', reject)
    held.once('exit', () => reject(new Error('could not hold the file')))
  })
  return () =>
    new Promise((resolve) => {
      held.removeAllListeners('exit')
      held.once('exit', () => resolve())
      held.kill()
    })
}

if (WINDOWS)
  test('a file another program holds open stops the merge first; held only later, it alone is left out', async () => {
    const base = { 'a.txt': 'v1\n', 'b.bin': 'v1\n', 'm_held.txt': 'v1\n', 'z.txt': 'v1\n' }
    const next = {
      ...BOOM,
      'a.txt': 'v2\n',
      'b.bin': 'v2\n',
      'm_held.txt': 'v2\n',
      'n/new.txt': 'n\n',
      'z.txt': 'v2\n'
    }
    const first = await ahead(base, next)
    const before = await snapshot(first)
    const free = await holding(join(first.dir, 'm_held.txt'))
    const refused = await fails(first, /./).finally(free)
    assert.deepEqual(await snapshot(first), before)
    assert.ok(/^Another program has these files open, so nothing was changed: m_held\.txt\./.test(refused), refused)

    // the program opens it once Git is already writing: b.bin's filter waits for that
    const second = await ahead(base, next)
    const [wanted, held] = [join(second.root, 'wanted'), join(second.root, 'held')]
    await failing(
      second,
      true,
      `touch "${posix(wanted)}"; while [ ! -f "${posix(held)}" ]; do sleep 0.1; done`,
      'cat; exit 0'
    )
    const then = await snapshot(second)
    let release: () => Promise<void> = async () => undefined
    const watching = (async () => {
      while (!existsSync(wanted)) await new Promise((resolve) => setTimeout(resolve, 50))
      release = await holding(join(second.dir, 'm_held.txt'))
      await writeFile(held, '')
    })()
    const said = await fails(second, /./).finally(async () => {
      await watching
      await release()
    })
    assert.deepEqual(await snapshot(second), then)
    // it was never written, so nothing is left to check
    assert.ok(/m_held\.txt/.test(said) && !said.includes('left as they are now'), said)
  })

test('a file that becomes a submodule, or one that becomes files, is refused before anything is touched', async () => {
  const repo = await ahead(
    { a_sub: 'a file\n', 'b.txt': 'v1\n', 'm.bin': 'v1\n' },
    { ...BOOM, 'b.txt': 'v2\n', 'm.bin': 'v2\n' }
  )
  // the next commit turns a_sub into a submodule, which only the index can say without one to check out
  const { dir, git } = repo
  await git('read-tree', repo.to)
  await git('update-index', '--add', '--replace', '--cacheinfo', `160000,${repo.from},a_sub`)
  const tree = await git('write-tree')
  const to = await git('commit-tree', tree, '-p', repo.from, '-m', 'a submodule now')
  await git('read-tree', repo.from)
  await git('update-index', '-q', '--refresh')
  await failing(repo, true)
  const swapped = { ...repo, to }
  const before = await snapshot(swapped)
  const said = await fails(swapped, /./)
  assert.deepEqual(await snapshot(swapped), before)
  assert.ok(/^Nothing was changed: .*\(a_sub\)/.test(said), said)
  assert.equal(await blockedBetween(dir, repo.from, to), said)

  const [none, file, other] = ['0'.repeat(40), 'a'.repeat(40), 'b'.repeat(40)]
  const swaps = (...records: string[]) => submoduleSwaps(parseRawDiff(records.map((each) => `${each}\0`).join('')))
  const sub = (path: string) => [`:000000 160000 ${none} ${file} A`, path]
  // only new, only gone or moved on: no file is concerned
  assert.deepEqual(
    swaps(
      ...sub('lib'),
      `:160000 160000 ${file} ${other} M`,
      'vendor',
      `:160000 000000 ${file} ${none} D`,
      'old',
      `:100644 100644 ${file} ${other} M`,
      '.gitmodules'
    ),
    []
  )
  // in the place of a folder's files, under what was a file, and files where a submodule was
  assert.deepEqual(swaps(...sub('lib'), `:100644 000000 ${file} ${none} D`, 'lib/a.c'), ['lib'])
  assert.deepEqual(swaps(...sub('lib/inner'), `:100644 000000 ${file} ${none} D`, 'lib'), ['lib/inner'])
  assert.deepEqual(swaps(`:160000 000000 ${file} ${none} D`, 'lib', `:000000 100644 ${none} ${file} A`, 'lib/a.c'), [
    'lib'
  ])
})

test('a commit someone makes meanwhile is theirs; what the merge wrote is still taken back', async () => {
  const repo = await ahead(
    { 'a.txt': 'v1\n', 'm.bin': 'v1\n', 'x.txt': 'v1\n' },
    { ...BOOM, 'a.txt': 'v2\n', 'm.bin': 'v2\n' }
  )
  const tree = await repo.git('rev-parse', `${repo.from}^{tree}`)
  const theirs = await repo.git('commit-tree', tree, '-p', repo.from, '-m', 'theirs')
  await failing(
    repo,
    true,
    `git --git-dir="${posix(join(repo.dir, '.git'))}" update-ref refs/heads/main ${theirs}`,
    'cat; exit 0'
  )
  const before = await snapshot(repo)
  await fails(repo, /./)
  assert.deepEqual(await snapshot(repo), { ...before, head: theirs })
})

test('ignored files stop the merge wherever they stand, and nothing is ever stashed for it', async () => {
  const repo = await ahead(
    { '.gitignore': '.env\nsecret\n', 'bar/one.txt': '1\n', 'a.txt': 'v1\n' },
    { '.env': 'theirs\n', 'secret/key.txt': 'theirs\n', 'bar/one.txt': null, bar: 'a file now\n', 'a.txt': 'v2\n' },
    { 'merge.autoStash': 'true' }
  )
  // in the place of a new file, of a new folder, and inside a folder that would become a file
  await writeFile(join(repo.dir, '.env'), 'mine\n')
  await writeFile(join(repo.dir, 'secret'), 'mine\n')
  await writeFile(join(repo.dir, 'bar', '.env'), 'mine too\n')
  let before = await snapshot(repo)
  await fails(repo, /: \.env, secret\. Nothing was changed/)
  assert.deepEqual(await snapshot(repo), before)
  await rm(join(repo.dir, '.env'))
  await rm(join(repo.dir, 'secret'))
  before = await snapshot(repo)
  await fails(repo, /./)
  assert.deepEqual(await snapshot(repo), before)
  assert.equal(await readFile(join(repo.dir, 'bar', '.env'), 'utf8'), 'mine too\n')

  // an edit in the way is the user's to move, whatever merge.autoStash says
  await rm(join(repo.dir, 'bar', '.env'))
  await writeFile(join(repo.dir, 'a.txt'), 'edited\n')
  before = await snapshot(repo)
  await fails(repo, /./)
  assert.deepEqual(await snapshot(repo), before)
  assert.equal(await repo.git('stash', 'list'), '')
})

test('a raw diff is read path by path', () => {
  const [a, b, none] = ['a'.repeat(40), 'b'.repeat(40), '0'.repeat(40)]
  assert.deepEqual(
    parseRawDiff(`:100644 100755 ${a} ${b} M\0src/a b.ts\0:000000 160000 ${none} ${b} A\0vendor/lib\0`),
    [
      {
        status: 'M',
        path: 'src/a b.ts',
        old: { mode: '100644', blob: a },
        new: { mode: '100755', blob: b },
        submodule: false
      },
      {
        status: 'A',
        path: 'vendor/lib',
        old: { mode: '000000', blob: none },
        new: { mode: '160000', blob: b },
        submodule: true
      }
    ]
  )
})
