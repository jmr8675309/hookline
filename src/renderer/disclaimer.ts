import source from '../../DISCLAIMER.md?raw'

/** The file without its heading, so that the app and the file always say the same. */
const TEXT = source.replace(/^#.*$/m, '').trim()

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
