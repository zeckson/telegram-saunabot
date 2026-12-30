import { assert, assertEquals, assertStringIncludes } from '@std/assert'
import {
	buildSweepFailureReport,
	buildSweepSuccessReport,
} from './reject.messages.ts'

Deno.test({
	name: 'stale sweep report tests',
	async fn(t) {
		await t.step('success report contains all counters', () => {
			const report = buildSweepSuccessReport({
				rejected: 2,
				failed: 1,
				backfilled: 3,
			})
			assertStringIncludes(report.text, `Отменены: 2`)
			assertStringIncludes(report.text, `Ошибки: 1`)
			assertStringIncludes(report.text, `Дата проставлена: 3`)
		})

		await t.step('success report with zero counters', () => {
			const report = buildSweepSuccessReport({
				rejected: 0,
				failed: 0,
				backfilled: 0,
			})
			assertStringIncludes(report.text, `Отменены: 0`)
			assertStringIncludes(report.text, `Ошибки: 0`)
			assertStringIncludes(report.text, `Дата проставлена: 0`)
		})

		await t.step('failure report contains Error message', () => {
			const report = buildSweepFailureReport(new Error(`boom`))
			assertStringIncludes(report.text, `boom`)
		})

		await t.step('failure report is generic for non-Error values', () => {
			for (const value of [`string error`, undefined, null, 42, {}]) {
				const report = buildSweepFailureReport(value)
				assertStringIncludes(report.text, `неизвестная ошибка`)
			}
		})

		await t.step('failure report is generic for Error without message', () => {
			const report = buildSweepFailureReport(new Error(``))
			assertStringIncludes(report.text, `неизвестная ошибка`)
		})

		await t.step('failure report truncates long error message', () => {
			const report = buildSweepFailureReport(new Error(`x`.repeat(10_000)))
			assert(report.text.length < 4096)
			assertEquals(report.text.includes(`x`.repeat(10_000)), false)
			assertStringIncludes(report.text, `…`)
		})
	},
})
