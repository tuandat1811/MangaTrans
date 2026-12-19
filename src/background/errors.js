// Errors whose message is safe and useful to show to the user.
export class UserError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}
