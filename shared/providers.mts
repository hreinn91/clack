import type { Provider } from './protocol.ts';

/** Common labels for model menus, messages, handovers and activity. */
const labels: Record<Provider, { name: string; maker: string }> = {
  claude: { name: 'Claude', maker: 'Anthropic' },
  codex: { name: 'Codex', maker: 'OpenAI' },
  antigravity: { name: 'Antigravity', maker: 'Google' },
};

export function providerName(provider: Provider = 'claude') {
  return labels[provider].name;
}

export function providerMaker(provider: Provider) {
  return labels[provider].maker;
}

export function isProvider(value: unknown): value is Provider {
  return typeof value === 'string' && Object.hasOwn(labels, value);
}
