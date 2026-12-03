import type { PhoneFlowContext } from '../phone-context.ts'
import { successMessage } from '../phone.messages.ts'

export const notifyUserContactReceived = async (context: PhoneFlowContext) => {
  const channelChats = context.approvedChats
  const approved = channelChats && channelChats.length > 0

  await context.replyFmt(successMessage(approved), {
		reply_markup: {
			remove_keyboard: true, // Removes the reply keyboard
		},
	})
	return { ok: true }
}
