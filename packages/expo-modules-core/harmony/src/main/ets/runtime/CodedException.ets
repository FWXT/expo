/** Stable Expo-style error payload for ModuleDefinition implementations. */
export class CodedException extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}
