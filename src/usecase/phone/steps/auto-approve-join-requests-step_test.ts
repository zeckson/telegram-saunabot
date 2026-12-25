import '../../../util/test-env.ts'
import { assert, assertEquals } from '@std/assert'
import { GrammyError } from 'grammy'
import { Chat } from 'grammy/types'
import { DenoStore } from '../../../store/denostore.ts'
import { AccessStore } from '../../../store/access-store.ts'
import { User } from '../../../type/user.type.ts'
import { PhoneFlowContext } from '../phone-context.ts'
import { autoApproveJoinRequestsStep } from './auto-approve-join-requests-step.ts'

type GrammyErrorPayload = ConstructorParameters<typeof GrammyError>[1]

Deno.test({
	name: 'autoApproveJoinRequestsStep tests',
	sanitizeResources: false,
	async fn(t) {
		const kv = await Deno.openKv(':memory:')
		const denoStore = new DenoStore(kv)
		const accessStore = new AccessStore(denoStore)

		const mockUser = new User(
			{
				id: 1,
				first_name: 'Test',
				is_bot: false,
			} as unknown as ConstructorParameters<typeof User>[0],
		)

		const mockChat: Chat = {
			id: 123,
			type: 'group',
			title: 'Test Group',
		}

		const ok = () => Promise.resolve()

		await t.step(
			'should do nothing when there are no pending requests',
			async () => {
				const approveCalls: { chatId: number; userId: number }[] = []
				const ctx = {
					user: mockUser,
					store: denoStore,
					api: {
						approveChatJoinRequest: (
							chatId: number,
							userId: number,
						) => {
							approveCalls.push({ chatId, userId })
						},
					},
				} as unknown as PhoneFlowContext

				const result = await autoApproveJoinRequestsStep(ctx)

				assertEquals(result.ok, true)
				assertEquals(approveCalls.length, 0)
				assertEquals(ctx.approvedChats, undefined)
			},
		)

		await t.step('should approve pending requests', async () => {
			await accessStore.request(mockUser, mockChat)

			const approveCalls: { chatId: number; userId: number }[] = []

			const ctx = {
				user: mockUser,
				store: denoStore,
				phone: '79991234567',
				api: {
					approveChatJoinRequest: (
						chatId: number,
						userId: number,
					) => {
						approveCalls.push({ chatId, userId })
					},
					sendMessage: ok,
				},
			} as unknown as PhoneFlowContext

			const result = await autoApproveJoinRequestsStep(ctx)

			assertEquals(result.ok, true)
			assertEquals(approveCalls.length, 1)
			assertEquals(approveCalls[0], { chatId: 123, userId: 1 })
			assertEquals(ctx.approvedChats, [mockChat])

			// Verify store states
			const pending = await accessStore.listPendingRequests(1)
			assertEquals(pending.length, 0)

			// Verify it was approved in store (key: access, approve, 1, chat, 123)
			const approved = await denoStore.load([
				'access',
				'approve',
				1,
				'chat',
				123,
			])
			assertEquals(approved, mockChat)
		})

		await t.step('should NOT approve if phone is NOT Russian', async () => {
			await accessStore.request(mockUser, mockChat)

			const approveCalls: { chatId: number; userId: number }[] = []
			const ctx = {
				user: mockUser,
				store: denoStore,
				phone: '1234567890', // non-Russian
				api: {
					approveChatJoinRequest: (
						chatId: number,
						userId: number,
					) => {
						approveCalls.push({ chatId, userId })
					},
				},
			} as unknown as PhoneFlowContext

			const result = await autoApproveJoinRequestsStep(ctx)

			assertEquals(result.ok, true)
			assertEquals(approveCalls.length, 0)
			assertEquals(ctx.approvedChats, undefined)

			// Pending requests should be cleared
			const pending = await accessStore.listPendingRequests(1)
			assertEquals(pending.length, 0)
		})

		await t.step(
			'should approve if phone IS Russian (starts with 7)',
			async () => {
				await accessStore.request(mockUser, mockChat)

				const approveCalls: { chatId: number; userId: number }[] = []
				const ctx = {
					user: mockUser,
					store: denoStore,
					phone: '79991234567',
					api: {
						approveChatJoinRequest: (
							chatId: number,
							userId: number,
						) => {
							approveCalls.push({ chatId, userId })
						},
						sendMessage: ok,
					},
				} as unknown as PhoneFlowContext

				const result = await autoApproveJoinRequestsStep(ctx)

				assertEquals(result.ok, true)
				assertEquals(approveCalls.length, 1)
				assertEquals(ctx.approvedChats, [mockChat])
			},
		)

		await t.step(
			'should approve if phone IS Russian (starts with +7)',
			async () => {
				await accessStore.request(mockUser, mockChat)

				const approveCalls: { chatId: number; userId: number }[] = []
				const ctx = {
					user: mockUser,
					store: denoStore,
					phone: '+79991234567',
					api: {
						approveChatJoinRequest: (
							chatId: number,
							userId: number,
						) => {
							approveCalls.push({ chatId, userId })
						},
						sendMessage: ok,
					},
				} as unknown as PhoneFlowContext

				const result = await autoApproveJoinRequestsStep(ctx)

				assertEquals(result.ok, true)
				assertEquals(approveCalls.length, 1)
				assertEquals(ctx.approvedChats, [mockChat])
			},
		)

		await t.step('should handle GrammyError during approval', async () => {
			await accessStore.request(mockUser, mockChat)

			const grammyError = new GrammyError(
				'Not authorized',
				{
					ok: false,
					error_code: 403,
					description: 'Forbidden',
				} as GrammyErrorPayload,
				'approveChatJoinRequest',
				{},
			)

			const ctx = {
				user: mockUser,
				store: denoStore,
				phone: '79991234567',
				api: {
					approveChatJoinRequest: () => {
						throw grammyError
					},
					sendMessage: ok,
				},
			} as unknown as PhoneFlowContext

			const result = await autoApproveJoinRequestsStep(ctx)

			assertEquals(result.ok, true)
			assertEquals(ctx.approvedChats, undefined)

			// Verify error was saved in store
			const errorData = await denoStore.load([
				'access',
				'error',
				1,
				'chat',
				123,
			])
			assert(errorData !== undefined)
			assertEquals((errorData as { error_code: number }).error_code, 403)

			// Pending requests should be cleared anyway
			const pending = await accessStore.listPendingRequests(1)
			assertEquals(pending.length, 0)
		})

		await t.step(
			'should process multiple requests, some with errors',
			async () => {
				const mockChat2: Chat = {
					id: 456,
					type: 'group',
					title: 'Test Group 2',
				}
				await accessStore.request(mockUser, mockChat)
				await accessStore.request(mockUser, mockChat2)

				const approveCalls: number[] = []
				const ctx = {
					user: mockUser,
					store: denoStore,
					phone: '79991234567',
					api: {
						approveChatJoinRequest: (chatId: number) => {
							if (chatId === 123) {
								throw new GrammyError(
									'Failed 123',
									{
										ok: false,
										error_code: 400,
										description: 'Bad Request',
									} as GrammyErrorPayload,
									'approveChatJoinRequest',
									{},
								)
							}
							approveCalls.push(chatId)
						},
						sendMessage: ok,
					},
				} as unknown as PhoneFlowContext

				const result = await autoApproveJoinRequestsStep(ctx)

				assertEquals(result.ok, true)
				assertEquals(approveCalls, [456])
				assertEquals(ctx.approvedChats, [mockChat2])

				// Error for 123 should be in store
				const errorData = await denoStore.load([
					'access',
					'error',
					1,
					'chat',
					123,
				])
				assert(errorData !== undefined)
				assertEquals(
					(errorData as { error_code: number }).error_code,
					400,
				)

				// Approval for 456 should be in store
				const approved = await denoStore.load([
					'access',
					'approve',
					1,
					'chat',
					456,
				])
				assertEquals(approved, mockChat2)

				// Pending requests should be cleared
				const pending = await accessStore.listPendingRequests(1)
				assertEquals(pending.length, 0)
			},
		)

		kv.close()
	},
})
