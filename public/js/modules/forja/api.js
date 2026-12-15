import { t } from '../../ui/i18n.js';

export async function request(url, options) {
  let response;
  try {
    response = await fetch(url, options);
  } catch {
    throw new Error(t('forja.error.request', 'La Forja no respondió.'));
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || t('forja.error.request', 'La Forja no respondió.'));
  return data;
}
