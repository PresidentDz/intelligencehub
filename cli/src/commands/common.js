import { ApiClient } from '../http.js';
import { resolveRuntime } from '../runtime.js';

export async function authenticated(context) {
  const runtime = await resolveRuntime({
    options: context.options,
    env: context.env,
    home: context.home
  });
  return {
    runtime,
    client: new ApiClient({
      apiBase: runtime.apiBase,
      token: runtime.token,
      fetchImpl: context.fetchImpl
    })
  };
}
