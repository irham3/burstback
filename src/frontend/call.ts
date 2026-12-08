import { invoke } from '@forge/bridge';

/** `invoke` is typed as either the resolver's value or a wrapper around it; the resolvers here return the value. */
export async function call<T extends object>(name: string, payload?: Record<string, unknown>): Promise<T> {
  const response = await invoke<T>(name, payload);
  return 'body' in response ? (response.body as T) : (response as T);
}
