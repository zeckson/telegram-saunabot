import '../util/test-env.ts'
import { assert, assertEquals, assertExists } from '@std/assert'
import { Chat } from 'grammy/types'
import { User } from '../type/user.type.ts'
import { AccessStore, PendingRequest } from './access-store.ts'
import { DenoStore } from './denostore.ts'

const makeUser = (id: number) =>
	new User(
		{
			id,
			first_name: `Test`,
			is_bot: false,
		} as unknown as ConstructorParameters<typeof User>[0],
	)

const makeChat = (id: number): Chat => ({
	id,
	type: `group`,
	title: `Test Group ${id}`,
})

Deno.test({
	name: 'AccessStore tests',
	sanitizeResources: false,
	async fn(t) {
		const store = new DenoStore(await Deno.openKv(`:memory:`))
		const accessStore = new AccessStore(store)

		await t.step(
			`request stores chat with requestedAt timestamp`,
			async () => {
				const before = Date.now()
				await accessStore.request(makeUser(1), makeChat(100))
				const after = Date.now()

				const saved = await store.load<PendingRequest>([
					`access`,
					`request`,
					1,
					`chat`,
					100,
				])
				assertExists(saved)
				assertEquals(saved.chat, makeChat(100))
				assert(typeof saved.requestedAt === `number`)
				assert(
					saved.requestedAt >= before && saved.requestedAt <= after,
				)
			},
		)

		await t.step(
			`listPendingRequests returns chats for a user`,
			async () => {
				const chats = await accessStore.listPendingRequests(1)
				assertEquals(chats, [makeChat(100)])
			},
		)

		await t.step(
			`listAllPendingRequests lists requests across users`,
			async () => {
				await accessStore.request(makeUser(2), makeChat(200))
				await accessStore.request(makeUser(1), makeChat(101))

				const all = await accessStore.listAllPendingRequests()
				assertEquals(all.length, 3)

				const summary = all
					.map((r) => `${r.userId}:${r.chat.id}`)
					.sort()
				assertEquals(summary, [`1:100`, `1:101`, `2:200`])

				for (const request of all) {
					assert(typeof request.requestedAt === `number`)
				}
			},
		)

		await t.step(
			`legacy record without requestedAt is listed`,
			async () => {
				await store.save(
					[`access`, `request`, 3, `chat`, 300],
					makeChat(300),
				)

				const chats = await accessStore.listPendingRequests(3)
				assertEquals(chats, [makeChat(300)])

				const all = await accessStore.listAllPendingRequests()
				const legacy = all.find((r) => r.userId === 3)
				assertExists(legacy)
				assertEquals(legacy.chat, makeChat(300))
				assertEquals(legacy.requestedAt, undefined)
			},
		)

		await t.step(`removeRequest deletes a single record`, async () => {
			await accessStore.removeRequest(1, 100)

			const chats = await accessStore.listPendingRequests(1)
			assertEquals(chats, [makeChat(101)])

			const all = await accessStore.listAllPendingRequests()
			assertEquals(all.length, 3)
			assert(!all.some((r) => r.userId === 1 && r.chat.id === 100))
		})

		store.close()
	},
})
