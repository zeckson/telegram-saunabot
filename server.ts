import { bot, DEFAULT_CONFIG, onAfterInit } from './src/bot.ts'
import { webhookCallback } from './src/deps.ts'
import { registerStaleRequestCron } from './src/usecase/access/register-stale-request-cron.ts'

registerStaleRequestCron(bot)

const handleUpdate: (...args: Request[]) => Promise<Response> = webhookCallback(
  bot,
  'std/http',
)

const projectId = Deno.env.get(`DENO_PROJECT_ID`) || `telegram-saunabot`

const deployUrl = `https://${projectId}.zeckson.deno.net`

const getDefaultResponse = () => new Response(
  `Hello World!
${deployUrl}`,
  {
    headers: { 'content-type': 'text/plain' },
  },
)

Deno.serve(async (req) => {
  let response = getDefaultResponse()

  const start = Date.now()
  if (req.method == 'POST') {
    const url = new URL(req.url)
    if (url.pathname.slice(1) == bot.token) {
      console.log('Got webhook request')
      try {
        response = await handleUpdate(req)
      } catch (err) {
        console.error(err)

        response = Response.error()
      }
    }
  }

  console.debug(
    `${req.method} ${req.url} - ${response.status} "${response.type}" in ${
      Date.now() - start
    }ms`,
  )
  return response
})

console.log(`Deno deploy url: ${deployUrl}`)

if (Deno.env.get(`SETUP_WEBHOOK`)) {
  // 5. Set webhook on start
  await bot.api.setWebhook(`${deployUrl}/${bot.token}`, DEFAULT_CONFIG)

  console.log(`Webhook is set to production url: ${deployUrl}`)
} else {
  console.log(`Webhook is not set`)
}

await bot.init()

onAfterInit()
