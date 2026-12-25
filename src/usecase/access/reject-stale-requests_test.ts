import '../../util/test-env.ts'
import { assertEquals, assertExists } from '@std/assert'
import { Bot } from 'grammy'
import { Chat } from 'grammy/types'
import { AccessStore, PendingRequest } from '../../store/access-store.ts'
import { DenoStore } from '../../store/denostore.ts'
import { BotContext } from '../../type/context.ts'
import { Config } from '../../util/config.ts'
import {
	rejectStaleRequests,
	STALE_REQUEST_AGE_MS,
} from './reject-stale-requests.ts'

const NOW = Date.UTC(2026, 0, 1)
const DAY = 24 * 60 * 60 * 1000

const makeChat = (id: number): Chat => ({
	id,
	type: `group`,
	title: `Test Group ${id}`,
})

const setup = async (opts: { failDecline?: boolean } = {}) => {
	const store = new DenoStore(await Deno.openKv(`:memory:`))
	const declined: Array<[number, number]> = []
	const messages: unknown[] = []

	const bot = {
		init: async () => {},
		botInfo: { id: 999, is_bot: true, first_name: `Bot`, username: `bot` },
		api: {
			declineChatJoinRequest: (chatId: number, userId: number) => {
				if (opts.failDecline) throw new Error(`Telegram is down`)
				declined.push([chatId, userId])
			},
			sendMessage: (...args: unknown[]) => {
				messages.push(args)
			},
		},
	} as unknown as Bot<BotContext>

	const save = (userId: number, chat: Chat, requestedAt?: number) =>
		store.save<PendingRequest>([
			`access`,
			`request`,
			userId,
			`chat`,
			chat.id,
		], {
			chat,
			requestedAt,
		})

	return { store, bot, declined, messages, save }
}

Deno.test({
	name: 'rejectStaleRequests tests',
	sanitizeResources: false,
	async fn(t) {
		await t.step('empty store completes with zero counts', async () => {
			const { store, bot } = await setup()

			const result = await rejectStaleRequests(store, bot, NOW)

			assertEquals(result, { rejected: 0, failed: 0, backfilled: 0 })
			store.close()
		})

		await t.step(
			'request 8 days old is declined, removed and audited',
			async () => {
				const { store, bot, declined, messages, save } = await setup()
				await save(1, makeChat(100), NOW - 8 * DAY)

				const result = await rejectStaleRequests(store, bot, NOW)

				assertEquals(result, { rejected: 1, failed: 0, backfilled: 0 })
				assertEquals(declined, [[100, 1]])
				assertEquals(messages.length, Config.ADMIN_IDS.length)

				const remaining = await new AccessStore(store)
					.listAllPendingRequests()
				assertEquals(remaining.length, 0)

				const audit = await store.load(
					[`access`, `reject`, 1, `chat`, 100],
				)
				assertExists(audit)
				store.close()
			},
		)

		await t.step('request exactly 7 days old is declined', async () => {
			const { store, bot, declined, save } = await setup()
			await save(2, makeChat(200), NOW - STALE_REQUEST_AGE_MS)

			const result = await rejectStaleRequests(store, bot, NOW)

			assertEquals(result.rejected, 1)
			assertEquals(declined, [[200, 2]])
			store.close()
		})

		await t.step('request 1 day old is left untouched', async () => {
			const { store, bot, declined, save } = await setup()
			await save(3, makeChat(300), NOW - 1 * DAY)

			const result = await rejectStaleRequests(store, bot, NOW)

			assertEquals(result, { rejected: 0, failed: 0, backfilled: 0 })
			assertEquals(declined, [])
			const remaining = await new AccessStore(store).listPendingRequests(
				3,
			)
			assertEquals(remaining, [makeChat(300)])
			store.close()
		})

		await t.step(
			'legacy record without timestamp is backfilled, not declined',
			async () => {
				const { store, bot, declined, save } = await setup()
				await save(4, makeChat(400))

				const result = await rejectStaleRequests(store, bot, NOW)

				assertEquals(result, { rejected: 0, failed: 0, backfilled: 1 })
				assertEquals(declined, [])

				const stored = await store.load<PendingRequest>([
					`access`,
					`request`,
					4,
					`chat`,
					400,
				])
				assertExists(stored)
				assertEquals(stored.requestedAt, NOW)
				store.close()
			},
		)

		await t.step(
			'failed decline keeps record and does not stop the loop',
			async () => {
				const { store, bot, save } = await setup({ failDecline: true })
				await save(5, makeChat(500), NOW - 9 * DAY)
				await save(6, makeChat(600), NOW - 1 * DAY)

				const result = await rejectStaleRequests(store, bot, NOW)

				assertEquals(result, { rejected: 0, failed: 1, backfilled: 0 })
				const remaining = await new AccessStore(store)
					.listAllPendingRequests()
				assertEquals(remaining.length, 2)
				store.close()
			},
		)

		await t.step(
			'each chat of one user is handled independently',
			async () => {
				const { store, bot, declined, save } = await setup()
				await save(7, makeChat(701), NOW - 10 * DAY)
				await save(7, makeChat(702), NOW - 2 * DAY)

				const result = await rejectStaleRequests(store, bot, NOW)

				assertEquals(result, { rejected: 1, failed: 0, backfilled: 0 })
				assertEquals(declined, [[701, 7]])
				const remaining = await new AccessStore(store)
					.listPendingRequests(7)
				assertEquals(remaining, [makeChat(702)])
				store.close()
			},
		)
	},
})
