import { Bot } from 'grammy'
import { AccessStore } from '../../store/access-store.ts'
import { DenoStore } from '../../store/denostore.ts'
import { BotContext } from '../../type/context.ts'
import { JoinRequestAction } from '../../type/join-request.ts'
import { User } from '../../type/user.type.ts'
import {
	declineJoinRequestPipeline,
	toCallbackContext,
} from '../callback/handle-callback-query.ts'
import { pipeline } from '../pipeline.ts'

export const STALE_REQUEST_AGE_MS = 7 * 24 * 60 * 60 * 1000

export const rejectStaleRequests = async (
	store: DenoStore,
	bot: Bot<BotContext>,
	now = Date.now(),
) => {
	const accessStore = new AccessStore(store)
	const declinePipeline = pipeline(`reject-stale`, declineJoinRequestPipeline)

	await bot.init()
	const ctx = {
		api: bot.api,
		store,
		user: new User(bot.botInfo),
	} as unknown as BotContext

	const result = { rejected: 0, failed: 0, backfilled: 0 }
	const requests = await accessStore.listAllPendingRequests()

	for (const request of requests) {
		const { userId, chat, requestedAt } = request

		if (requestedAt === undefined) {
			await store.save([`access`, `request`, userId, `chat`, chat.id], {
				chat,
				requestedAt: now,
			})
			result.backfilled++
			continue
		}

		if (now - requestedAt < STALE_REQUEST_AGE_MS) continue

		const outcome = await declinePipeline(toCallbackContext(ctx, {
			action: JoinRequestAction.DECLINE,
			userId,
			chatId: chat.id,
		}))

		if (outcome.ok) {
			await accessStore.reject({ id: userId }, chat)
			await accessStore.removeRequest(userId, chat.id)
			result.rejected++
		} else {
			result.failed++
			console.error(
				`Failed to reject stale request of user ${userId} in chat ${chat.id}`,
			)
		}
	}

	return result
}
