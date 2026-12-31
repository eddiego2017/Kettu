// Runs `pnpm test`. When it fails, runs the files that failed once more, on their own in a fresh
// process, and passes only if that run is clean: some upstream tests fail now and then on a busy
// runner. Whatever leaves doubt about what failed fails the job without a second run.
//
//   node tools/fork/run-tests.mjs

import { spawnSync } from 'node:child_process'
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/** More failed files than this are a real breakage. */
const MAX_FILES = 10
/** A run where everything fails would not fit in an annotation. */
const MAX_LINES = 60

const reporter = fileURLToPath(new URL('./test-report.mjs', import.meta.url))
const dir = mkdtempSync(path.join(os.tmpdir(), 'fork-tests-'))
const keyOf = ({ project, file }) => `${project}\0${file}`
const label = ({ project, file }) => `${path.relative(process.cwd(), file)} (${project})`
const firstLine = (text) => text.split('\n', 1)[0].slice(0, 300)

class Refused extends Error {}
const refuse = (why) => {
  throw new Refused(why)
}

function runTests(name, args = []) {
  const file = path.join(dir, `${name}.json`)
  const reporters = ['default', reporter]
  // Vitest adds it by itself only while no reporter is named.
  if (process.env.GITHUB_ACTIONS === 'true') reporters.push('github-actions')
  const { status, signal, error } = spawnSync(
    'pnpm',
    ['test', ...reporters.map((each) => `--reporter=${each}`), ...args],
    { stdio: 'inherit', env: { ...process.env, KETTU_TEST_REPORT: file } },
  )
  return { status, how: error?.message ?? signal ?? `exit code ${status}`, file }
}

function readReport(file) {
  let report
  try {
    report = JSON.parse(readFileSync(file, 'utf8'))
  } catch (error) {
    refuse(`its report cannot be read: ${firstLine(error.message)}`)
  }
  const { planned, files, unhandled, reason } = report ?? {}
  if (![planned, files, unhandled].every(Array.isArray) || typeof reason !== 'string') {
    refuse('its report is incomplete')
  }
  return report
}

/** The files to run again after a failed run, or a refusal where the report leaves doubt. */
function failedFiles({ planned, reason, files, unhandled }) {
  if (reason === 'interrupted') refuse('it was interrupted')
  const reported = new Set(files.map(keyOf))
  const unfinished = [
    ...planned.filter((each) => !reported.has(keyOf(each))),
    ...files.filter((each) => !['passed', 'failed', 'skipped'].includes(each.state)),
  ]
  if (unfinished.length > 0) refuse(`${unfinished.map(label).join(', ')} did not finish`)

  const failed = files.filter((each) => each.state === 'failed')
  if (failed.length === 0) refuse('no failed file is named')
  const again = new Set(failed)
  for (const error of unhandled) {
    // Vitest names the file that ran at the time, which is not always the one that threw.
    const inStack = files.filter((each) => error.stack.includes(each.file))
    const during = files.filter((each) => each.file === error.file)
    if (during.length === 0 || !during.some((each) => again.has(each) || inStack.includes(each))) {
      refuse(`no file can be told for an unhandled error: ${firstLine(error.message)}`)
    }
    for (const each of [...during, ...inStack]) again.add(each)
  }
  if (again.size > MAX_FILES) refuse(`${again.size} files failed, more than ${MAX_FILES}`)
  return [...again]
}

/** Refuses a second run that did anything but pass every file, and every test that had failed. */
function checkSecondRun(first, { reason, files, unhandled }) {
  if (reason !== 'passed' || unhandled.length > 0) refuse('it did not pass')
  const ran = new Map(files.map((each) => [keyOf(each), each]))
  if (ran.size !== first.length || !first.every((each) => ran.has(keyOf(each)))) {
    refuse('it did not run exactly the files that had failed')
  }
  for (const each of first) {
    const { state, tests } = ran.get(keyOf(each))
    const passed = new Set(tests.filter((test) => test.state === 'passed').map((test) => test.name))
    if (state !== 'passed' || passed.size === 0) refuse(`${label(each)} ran no test that passed`)
    const missing = each.tests.find((test) => test.state === 'failed' && !passed.has(test.name))
    if (missing) refuse(`${label(each)} did not pass "${missing.name}"`)
  }
}

function describe({ files, unhandled }) {
  const lines = files
    .filter((each) => each.state === 'failed')
    .flatMap((each) => [
      label(each),
      ...each.errors.map((error) => `  outside a test: ${firstLine(error.message)}`),
      ...each.tests
        .filter((test) => test.state === 'failed')
        .map((test) => `  ${test.name}: ${firstLine(test.errors[0]?.message ?? 'no error given')}`),
    ])
  for (const { message, file } of unhandled) {
    const during = file ? path.relative(process.cwd(), file) : 'an unknown file'
    lines.push(`unhandled error during ${during}: ${firstLine(message)}`)
  }
  const left = lines.length - MAX_LINES
  return left > 0 ? [...lines.slice(0, MAX_LINES), `and ${left} more lines`] : lines
}

function tell(level, title, lines) {
  const text = lines.join('\n')
  const escaped = text.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A')
  console.log(`\n::${level} title=${title}::${escaped}`)
  if (process.env.GITHUB_STEP_SUMMARY) {
    const block = text.replaceAll('```', "'''")
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### ${title}\n\n\`\`\`\n${block}\n\`\`\`\n\n`)
  }
}

function main() {
  const first = runTests('first')
  if (first.status === 0) return 0

  let again
  try {
    // Vitest ends a run whose tests failed with 1.
    if (first.status !== 1) refuse(`it ended with ${first.how}`)
    const report = readReport(first.file)
    tell('warning', 'Tests failed in the first run', describe(report))
    again = failedFiles(report)
  } catch (error) {
    if (!(error instanceof Refused)) throw error
    tell('error', 'Tests failed and were not run again', [`The first run: ${error.message}.`])
    return 1
  }

  const projects = [...new Set(again.map((each) => each.project))]
  const second = runTests('second', [
    ...projects.map((project) => `--project=${project}`),
    ...new Set(again.map((each) => each.file)),
  ])
  try {
    if (second.status !== 0) refuse(`it ended with ${second.how}`)
    checkSecondRun(again, readReport(second.file))
  } catch (error) {
    if (!(error instanceof Refused)) throw error
    tell('error', 'Tests failed in the second run too', [`The second run: ${error.message}.`])
    return 1
  }
  tell('warning', 'Tests passed only in the second run', again.map(label))
  return 0
}

try {
  process.exitCode = main()
} finally {
  rmSync(dir, { recursive: true, force: true })
}
