// Writes CHANGELOG.md from the git history: one section per release tag (vX.Y.Z), newest first, each
// listing its commits (subject, then the body's bullet lines). Runs on "npm version" (the "version"
// script in package.json), so the release being made gets a section for the commits since the last tag.
//   node scripts/changelog.mjs [version]
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = new URL('..', import.meta.url).pathname
const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim()
const next = process.argv[2] ?? process.env.npm_package_version

const tags = git('tag', '--list', 'v*', '--sort=-v:refname').split('\n').filter(Boolean)
const dateOf = ref => git('log', '-1', '--format=%as', ref)

/** Commits in a range as markdown: the subject in bold (minus "BurnParquet vX:"), then body bullets. */
function section(range) {
  const SEP = '\u001e'
  const out = git('log', '--no-merges', `--format=%s%n%b${SEP}`, range)
  return out.split(SEP).map(c => c.trim()).filter(Boolean).map(c => {
    const [subject, ...body] = c.split('\n')
    const bullets = body.filter(l => !/^Co-Authored-By:/i.test(l)).join('\n').trim()
    return `- **${subject.replace(/^BurnParquet v[\d.]+:\s*/, '')}**${bullets ? `\n${bullets.replace(/^/gm, '  ')}` : ''}`
  }).join('\n')
}

const parts = ['# Changelog', '', 'Written by `scripts/changelog.mjs` from the git history on each `npm version`.', '']
const unreleased = section(tags.length ? `${tags[0]}..HEAD` : 'HEAD')
if (unreleased && next && `v${next}` !== tags[0]) parts.push(`## ${next} · ${new Date().toISOString().slice(0, 10)}`, '', unreleased, '')
tags.forEach((tag, i) => {
  const range = i + 1 < tags.length ? `${tags[i + 1]}..${tag}` : tag
  parts.push(`## ${tag.slice(1)} · ${dateOf(tag)}`, '', section(range) || '- (no changes)', '')
})
writeFileSync(join(ROOT, 'CHANGELOG.md'), parts.join('\n'))
console.log(`CHANGELOG.md: ${tags.length} releases${unreleased && next ? ` + ${next}` : ''}`)
