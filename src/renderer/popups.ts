const GAP = 6

/** Menus open above the button that belongs to them, and stay inside the window. */
export function placePopups(): void {
  for (const button of document.querySelectorAll<HTMLButtonElement>('[popovertarget]')) {
    const menu = document.getElementById(button.getAttribute('popovertarget')!)!
    button.setAttribute('aria-expanded', 'false')
    // As wide as the menu was when it was last on screen. A closed menu has no width.
    let width = 0
    const place = () => {
      if (menu.offsetWidth > 0) width = menu.offsetWidth
      const { left, top } = button.getBoundingClientRect()
      menu.style.bottom = `${innerHeight - top + GAP}px`
      menu.style.left = `${Math.max(GAP, Math.min(left, innerWidth - width - GAP))}px`
    }
    // A menu is on screen before the page hears 'toggle', and a busy page hears it late. So the menu is put by its
    // button already before it shows, or it would stand for a moment where the button was when it last opened,
    // which can be outside a window that has been made narrower since.
    menu.addEventListener('beforetoggle', (e) => { if ((e as ToggleEvent).newState === 'open') place() })
    menu.addEventListener('toggle', () => {
      const open = menu.matches(':popover-open')
      button.setAttribute('aria-expanded', String(open))
      if (open) place()
    })
    new ResizeObserver(() => menu.matches(':popover-open') && place()).observe(menu)
    addEventListener('resize', () => menu.matches(':popover-open') && place())
  }
}
