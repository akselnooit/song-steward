import { useState } from 'react'

type Theme = 'light' | 'dark'

export const savedTheme = () => (localStorage.getItem('ss-theme') ?? 'dark') as Theme

/** Ustawia też kolor paska telefonu, żeby nie odcinał się od tła aplikacji. */
export function applyTheme(theme: Theme) {
  document.documentElement.setAttribute('data-theme', theme)
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#0a1121' : '#f3f7fc')
}

export function useTheme() {
  const [theme, setThemeState] = useState<Theme>(savedTheme)

  const setTheme = (t: Theme) => {
    localStorage.setItem('ss-theme', t)
    applyTheme(t)
    setThemeState(t)
  }

  return [theme, setTheme] as const
}
