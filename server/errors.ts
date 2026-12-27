/** Błąd, którego treść wolno pokazać użytkownikowi. */
export class Refusal extends Error {
  status: 400 | 401 | 403 | 404 | 409 | 429
  constructor(status: Refusal['status'], message: string) {
    super(message)
    this.status = status
  }
}
