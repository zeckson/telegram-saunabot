import { Chat, GrammyError } from '../deps.ts'
import { User } from '../type/user.type.ts'
import { DenoStore } from './denostore.ts'

export interface PendingRequest {
	chat: Chat
	requestedAt?: number
}

const toPendingRequest = (value: unknown): PendingRequest => {
	if (value && typeof value === `object` && `chat` in value) {
		return value as PendingRequest
	}
	return { chat: value as Chat }
}

export class AccessStore {
	constructor(private readonly store: DenoStore) {
	}

	async request(user: User, chat: Chat): Promise<boolean> {
		const pending: PendingRequest = { chat, requestedAt: Date.now() }
		return await this.store.save(
			[`access`, `request`, user.id, `chat`, chat.id],
			pending,
		)
	}

	async approve(user: User, chat: Chat): Promise<boolean> {
		return await this.store.save(
			[`access`, `approve`, user.id, `chat`, chat.id],
			chat,
		)
	}

	async reject(user: Pick<User, 'id'>, chat: Chat): Promise<boolean> {
		return await this.store.save([
			`access`,
			`reject`,
			user.id,
			`chat`,
			chat.id,
		], chat)
	}

	async error(user: User, chat: Chat, error: GrammyError): Promise<boolean> {
		return await this.store.save([
			`access`,
			`error`,
			user.id,
			`chat`,
			chat.id,
		], {
			message: error.message,
			error_code: error.error_code,
			description: error.description,
			method: error.method,
			payload: error.payload,
		})
	}

	async listPendingRequests(userId: number): Promise<Chat[]> {
		const prefix = [`access`, `request`, userId, `chat`]
		const entries = this.store.list<unknown>({ prefix })
		const chats: Chat[] = []
		for await (const entry of entries) {
			chats.push(toPendingRequest(entry.value).chat)
		}
		return chats
	}

	async listAllPendingRequests(): Promise<
		Array<PendingRequest & { userId: number }>
	> {
		const prefix = [`access`, `request`]
		const entries = this.store.list<unknown>({ prefix })
		const requests: Array<PendingRequest & { userId: number }> = []
		for await (const entry of entries) {
			requests.push({
				...toPendingRequest(entry.value),
				userId: entry.key[2] as number,
			})
		}
		return requests
	}

	async removeRequest(userId: number, chatId: number): Promise<void> {
		await this.store.delete([`access`, `request`, userId, `chat`, chatId])
	}

	async clearRequests(userId: number): Promise<void> {
		const prefix = [`access`, `request`, userId, `chat`]
		const entries = this.store.list<Chat>({ prefix })
		for await (const entry of entries) {
			await this.store.delete(entry.key)
		}
	}
}
