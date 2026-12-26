import source from '../../DISCLAIMER.md?raw'

/** The safety text of the file, so that the app and the file always say the same. The part after the next heading, on how Hookline was made, is only in the file. */
const TEXT = source.replace(/^#.*$/m, '').split(/^#/m)[0]!.trim()

/** Stays open until the button is pressed. Asks again next time when that could not be saved. */
export async function showDisclaimer(api: { disclaimerAccepted(): Promise<boolean>; acceptDisclaimer(): Promise<void> }): Promise<void> {
  for (const place of document.querySelectorAll('[data-disclaimer]')) place.textContent = TEXT
  if (await api.disclaimerAccepted().catch(() => false)) return
  const dialog = document.querySelector<HTMLDialogElement>('#disclaimer')!
  dialog.querySelector('button')!.addEventListener('click', () => {
    dialog.close()
    api.acceptDisclaimer().catch((error) => console.error('Could not save that the disclaimer was read', error))
  })
  dialog.showModal()
}
