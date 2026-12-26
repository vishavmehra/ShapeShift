// The kill switch (`?shapeshift=off`, packages/core/src/controller/kill-switch.ts `isKilled`), asked here because the engine must
// not load to answer it: any `shapeshift` parameter that reads "off". On this page it means no engine file at all (PF-07): no
// control strip, no "From <site>" screen, no window prompt; the chat shows every answer as the runtime always did.
export const isKilled = (search) => new URLSearchParams(search).getAll("shapeshift").some((value) => value.trim().toLowerCase() === "off");
