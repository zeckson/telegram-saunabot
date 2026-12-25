import { Bot } from 'grammy'
import { DenoStore } from '../../store/denostore.ts'
import { BotContext } from '../../type/context.ts'
import { rejectStaleRequests } from './reject-stale-requests.ts'

export const registerStaleRequestCron = (bot: Bot<BotContext>) => {
	Deno.cron('reject-stale-access-requests', '0 3 * * *', async () => {
		try {
			const result = await rejectStaleRequests(await DenoStore.get(), bot)
			console.log(`Stale access requests sweep finished:`, result)
		} catch (e) {
			console.error(`Stale access requests sweep failed:`, e)
		}
	})
}
