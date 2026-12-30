import {
	bold,
	code,
	fmt,
	FormattedString,
} from 'https://deno.land/x/grammy_parse_mode@1.10.0/format.ts'

export type StaleSweepResult = {
	rejected: number
	failed: number
	backfilled: number
}

const MAX_ERROR_LENGTH = 1000
const GENERIC_ERROR = `неизвестная ошибка`

const describeError = (error: unknown): string => {
	if (!(error instanceof Error) || error.message.length === 0) {
		return GENERIC_ERROR
	}
	return error.message.length > MAX_ERROR_LENGTH
		? `${error.message.slice(0, MAX_ERROR_LENGTH)}…`
		: error.message
}

export const buildSweepSuccessReport = (
	result: StaleSweepResult,
): FormattedString =>
	fmt`${bold(`Заявки обновлены:`)}
${bold(`Отменены:`)} ${result.rejected}
${bold(`Ошибки:`)} ${result.failed}
${bold(`Дата проставлена:`)} ${result.backfilled}`

export const buildSweepFailureReport = (error: unknown): FormattedString =>
	fmt`${bold(`Ошибка при обновлении заявок:`)}
${code(describeError(error))}`
