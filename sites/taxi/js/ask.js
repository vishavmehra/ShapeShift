// Asks the visitor one question in the page's native <dialog> (a form with two buttons whose values
// are "no" and "yes"). Resolves true only when the visitor presses the yes button: Escape, the No
// button and a closed dialog all answer false. Focus starts on the heading, which Enter cannot activate,
// so a stray Enter confirms nothing.
export function ask(dialog, bodyText) {
  dialog.querySelector("#confirm-body").textContent = bodyText;
  return new Promise((resolve) => {
    dialog.returnValue = "no";
    dialog.addEventListener("close", () => resolve(dialog.returnValue === "yes"), { once: true });
    dialog.showModal();
    dialog.querySelector("#confirm-h").focus();
  });
}
