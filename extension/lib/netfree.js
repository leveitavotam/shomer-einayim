// בדיקת החיבור לפי ויקי נטפרי. כתובת פנימית זו נענית גם בגרסת הסינון הישנה.
export async function detectNetFree() {
  try {
    const response = await fetch('https://api.internal.netfree.link/isnew', {
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      signal: AbortSignal.timeout(2500)
    });
    if (!response.ok) return false;
    const answer = (await response.text()).trim();
    return answer === '1' || answer === 'error';
  } catch {
    return false;
  }
}
