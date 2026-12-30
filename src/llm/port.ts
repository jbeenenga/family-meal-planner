/** Was die Planung von einem Sprachmodell braucht. Gemini ist der erste Anbieter, weitere lassen sich ergänzen. */
export interface LlmPort {
  readonly model: string;
  /** Antwortet mit einem JSON-Wert. Wirft bei Netz-, Kontingent- oder Formatfehlern. */
  generateJson(req: { system: string; prompt: string }): Promise<unknown>;
}
