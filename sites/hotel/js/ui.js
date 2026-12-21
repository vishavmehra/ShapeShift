// Small DOM helpers: the error-summary pattern and list filling. Text always goes in as
// text (textContent), never as an HTML string.
export const $ = (selector, root = document) => root.querySelector(selector);

export function setList(list, texts) {
  list.replaceChildren(
    ...texts.map((text) => {
      const li = document.createElement("li");
      li.textContent = text;
      return li;
    }),
  );
}

export function clearErrors() {
  const summary = $(".error-summary");
  if (summary) {
    summary.hidden = true;
    $("ul", summary).replaceChildren();
  }
  document.querySelectorAll(".field-error").forEach((el) => el.remove());
  document.querySelectorAll("[aria-invalid]").forEach((input) => {
    input.removeAttribute("aria-invalid");
    input.setAttribute("aria-describedby", input.dataset.describedby ?? "");
    if (!input.dataset.describedby) input.removeAttribute("aria-describedby");
  });
}

/**
 * errors: [{ field: "<input id>", message }]. Shows the summary, marks each field, links the
 * message to it and moves focus to the summary (WCAG 3.3.1, 3.3.3).
 * `field` may be "" for an error that belongs to no single field; it is listed without a link.
 */
export function showErrors(site, errors) {
  clearErrors();
  const summary = $(".error-summary");
  const items = errors.map(({ field, message }) => {
    const li = document.createElement("li");
    const input = field ? document.getElementById(field) : null;
    if (!input) {
      li.textContent = message;
      return li;
    }
    const link = document.createElement("a");
    link.href = `#${field}`;
    link.textContent = message;
    link.addEventListener("click", (event) => {
      event.preventDefault();
      input.focus();
    });
    li.append(link);
    input.dataset.describedby = input.getAttribute("aria-describedby") ?? "";
    const note = document.createElement("p");
    note.className = "field-error";
    note.id = `${field}-error`;
    const prefix = document.createElement("strong");
    prefix.textContent = site.t("error.prefix");
    note.append(prefix, ` ${message}`);
    input.closest(".field").insertBefore(note, input);
    input.setAttribute("aria-invalid", "true");
    input.setAttribute("aria-describedby", [note.id, input.dataset.describedby].filter(Boolean).join(" "));
    return li;
  });
  $("ul", summary).replaceChildren(...items);
  summary.hidden = false;
  summary.focus();
}
