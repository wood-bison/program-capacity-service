export interface RawMessage {
  topic: string;
  partition: number;
  offset: string;
  key: Buffer | null;
  value: Buffer | null;
}

export function readJsonValue(message: RawMessage): unknown {
  return JSON.parse(message.value?.toString('utf8') ?? '');
}
