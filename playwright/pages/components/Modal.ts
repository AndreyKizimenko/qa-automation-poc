import { Locator, Page } from '@playwright/test';

/**
 * A modal of Fleet's `Modal` component (frontend/components/Modal/Modal.tsx),
 * found by its title.
 *
 * The container is found by its class, `modal__modal_container`, and narrowed
 * by `.modal__header`, which holds the title and the ✕. (The container is also a
 * `dialog` labelled by that title.) Matching the header rather than any text in
 * the modal keeps a short title ("Query") from matching every modal that
 * mentions it. `hasText` matches a substring, case-insensitively, so
 * "Delete custom variable" finds the modal titled "Delete custom variable?".
 *
 * Page and component objects build their modals with this. Lint
 * (`suite/modal-in-component`) keeps the class in this file; the places that
 * predate it are recorded and move when next touched.
 */
export function fleetModal(page: Page, title: string | RegExp): Locator {
  return page.locator('.modal__modal_container').filter({ has: page.locator('.modal__header', { hasText: title }) });
}

/**
 * A modal's own Close button: the one its content renders, usually in its
 * footer. `.modal__content` wraps whatever the modal renders, so the lookup
 * stays inside the modal's body and never reaches the header's ✕.
 */
export function modalCloseButton(modal: Locator): Locator {
  return modal.locator('.modal__content').getByRole('button', { name: 'Close', exact: true });
}

/**
 * The ✕ in a modal's header, which every closable `Modal` renders, whatever its
 * content offers. `Modal` labels it "Close dialog" (`ariaLabel` on its header
 * `Button`), which sets it apart from a footer's "Close".
 */
export function modalDismissButton(modal: Locator): Locator {
  return modal.locator('.modal__header').getByRole('button', { name: 'Close dialog', exact: true });
}
