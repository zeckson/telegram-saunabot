import { bot } from './src/bot.ts'
import { DenoStore } from './src/store/denostore.ts'
import { rejectStaleRequests } from './src/usecase/access/reject-stale-requests.ts'
import { notifyAdmins } from './src/util/notifier.ts'

const AT_3AM_EVERYDAY = '0 3 * * *'
const EVERY_15_MINUTES_EVERYDAY = '15 * * * *'

Promise.all([
  Deno.cron('Reject after 1 week', AT_3AM_EVERYDAY, async () => {
    try {
      const result = await rejectStaleRequests(await DenoStore.get(), bot)
      console.log(`Stale access requests sweep finished:`, result)
    } catch (e) {
      console.error(`Stale access requests sweep failed:`, e)
    }
  }),
  Deno.cron('Test every 15 minutes', EVERY_15_MINUTES_EVERYDAY, async () => {
    try {
      await notifyAdmins((id) => bot.api.sendMessage(id, `Test message from cronjob. ${new Date().toISOString()}`))
      console.log('Test message sent to admins')
    } catch (e) {
      console.error('Failed to send test message to admins:', e)
    }
  })
]).catch((e) => console.error(`Failed to register stale access requests cron:`, e))
