import { bot } from './src/bot.ts'
import { DenoStore } from './src/store/denostore.ts'
import { rejectStaleRequests } from './src/usecase/access/reject-stale-requests.ts'

const AT_3AM_EVERYDAY = '0 3 * * *'

Promise.all([
  Deno.cron('Reject after 1 week', AT_3AM_EVERYDAY, async () => {
    try {
      const result = await rejectStaleRequests(await DenoStore.get(), bot)
      console.log(`Stale access requests sweep finished:`, result)
    } catch (e) {
      console.error(`Stale access requests sweep failed:`, e)
    }
  })
]).catch((e) => console.error(`Failed to register stale access requests cron:`, e))
