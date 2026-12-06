/** Test seam: jsdom cannot spy on `location.reload`. */
export function reloadPage(): void {
  window.location.reload();
}
