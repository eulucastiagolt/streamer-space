export function recentLogin(user: { authenticatedAt?: number }, now = Date.now()) {
  const time = user.authenticatedAt;
  return typeof time === 'number' && time <= now && now - time < 15 * 60_000;
}
