const TOKEN_KEY = 'wizard:token';
const LAST_GAME_KEY = 'wizard:lastGame';

export function getToken(): string {
  let token = localStorage.getItem(TOKEN_KEY);
  if (!token) {
    token = crypto.randomUUID();
    localStorage.setItem(TOKEN_KEY, token);
  }
  return token;
}

export function rememberGame(code: string): void {
  localStorage.setItem(LAST_GAME_KEY, code);
}

export function forgetGame(): void {
  localStorage.removeItem(LAST_GAME_KEY);
}

export function lastGame(): string | null {
  return localStorage.getItem(LAST_GAME_KEY);
}
