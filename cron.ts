import { bot } from './src/bot.ts'
import { FormattedString } from "./src/deps.ts"
import { DenoStore } from './src/store/denostore.ts'
import { BotContext } from './src/type/context.ts'
import { rejectStaleRequests } from './src/usecase/access/reject-stale-requests.ts'
import { buildSweepFailureReport, buildSweepSuccessReport } from './src/usecase/access/reject.messages.ts'
import { notifyAllAdmins } from "./src/util/notifier.ts"

const AT_3AM_EVERYDAY = '0 3 * * *'
const adminCtx = { api: bot.api } as unknown as BotContext

const runStaleSweep = async (): Promise<FormattedString> => {
  try {
    const result = await rejectStaleRequests(await DenoStore.get(), bot)
    console.log(`Stale access requests sweep finished:`, result)
    return buildSweepSuccessReport(result)
  } catch (e) {
    console.error(`Stale access requests sweep failed:`, e)
    return buildSweepFailureReport(e)
  }
}

Promise.all([
  Deno.cron('Reject after 1 week', AT_3AM_EVERYDAY, async () => {
    const report = await runStaleSweep()
    try {
      await notifyAllAdmins(adminCtx, report)
    } catch (e) {
      console.error(`Failed to notify admins about stale access requests sweep:`, e)
    }
  })
]).catch((e) => console.error(`Failed to register stale access requests cron:`, e))
