// A Vitest reporter for run-tests.mjs: writes what a run did to the file KETTU_TEST_REPORT names.
// Vitest's own json reporter leaves out the errors that no test caught.

import { writeFileSync } from 'node:fs'

const plain = (error) => ({
  message: String(error?.message ?? error),
  stack: String(error?.stack ?? ''),
})

export default class TestReport {
  planned = null

  onTestRunStart(specifications) {
    this.planned = specifications.map((spec) => ({
      project: spec.project.name,
      file: spec.moduleId,
    }))
  }

  onTestRunEnd(testModules, unhandledErrors, reason) {
    const files = testModules.map((module) => ({
      project: module.project.name,
      file: module.moduleId,
      state: module.state(),
      // What failed outside a test: loading the file, or a suite's hook.
      errors: [module, ...module.children.allSuites()].flatMap((suite) =>
        suite.errors().map(plain),
      ),
      tests: Array.from(module.children.allTests(), (test) => {
        const { state, errors } = test.result()
        return { name: test.fullName, state, errors: (errors ?? []).map(plain) }
      }),
    }))
    const unhandled = unhandledErrors.map((error) => ({
      ...plain(error),
      file: error?.VITEST_TEST_PATH ?? null,
    }))
    writeFileSync(
      process.env.KETTU_TEST_REPORT,
      JSON.stringify({ planned: this.planned, reason, files, unhandled }),
    )
  }
}
