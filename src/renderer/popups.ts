const GAP = 6

/** Menus open above the button that belongs to them, and stay inside the window. */
export function placePopups(): void {
  for (const button of document.querySelectorAll<HTMLButtonElement>('[popovertarget]')) {
    const menu = document.getElementById(button.getAttribute('popovertarget')!)!
    button.setAttribute('aria-expanded', 'false')
    const place = () => {
      const { left, top } = button.getBoundingClientRect()
      menu.style.bottom = `${innerHeight - top + GAP}px`
      menu.style.left = `${Math.max(GAP, Math.min(left, innerWidth - menu.offsetWidth - GAP))}px`
    }
    menu.addEventListener('toggle', () => {
      const open = menu.matches(':popover-open')
      button.setAttribute('aria-expanded', String(open))
      if (open) place()
    })
    new ResizeObserver(() => menu.matches(':popover-open') && place()).observe(menu)
    addEventListener('resize', () => menu.matches(':popover-open') && place())
  }
}
