// Exercise the actual queue and profile code with a narrow viewport and synthetic DOM.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import test from "node:test";

const script = readFileSync(new URL("../review/review.js", import.meta.url), "utf8");

test("mobile opens all drafts, skips, resumes and filters without a pilot gate", async () => {
  const nodes = new Map();
  const paths = [];
  const canvas = {
    beginPath() {}, clearRect() {}, stroke() {},
    moveTo() { paths.push("start"); }, lineTo() { paths.push("line"); },
  };
  const element = () => ({
    value: "", style: {}, events: {}, classList: { remove() {} },
    addEventListener(name, fn) { this.events[name] = fn; },
    append() {}, replaceChildren() {}, scrollIntoView() { this.scrolled = true; },
    getContext: () => canvas,
    querySelector: () => element(),
  });
  function select(key) {
    if (!nodes.has(key)) nodes.set(key, element());
    return nodes.get(key);
  }
  const trails = ["first", "second", "pilot"].map(slug => ({
    slug, name: slug, pilot: slug === "pilot", status: "needs_review", missing: [],
  }));
  let saved;
  const browser = vm.createContext({
    window: element(), document: { ...element(), body: element(), createElement: element, querySelector: select },
    matchMedia: query => ({ matches: query === "(max-width: 760px)" }),
    sessionStorage: { getItem() {}, setItem() {} },
    localStorage: { getItem: () => saved, setItem(key, value) { saved = value; } },
    L: { latLng: () => ({ distanceTo: () => 100 }) },
    data: { trails, allowImport: false },
  });
  select("#review-form").elements = { namedItem: select };
  vm.runInContext(script, browser);
  vm.runInContext(`
    request = async url => url === "/api/trails" ? data : {};
    fillForm = () => {};
    renderMap = async () => {};
  `, browser);
  async function login() {
    const form = select("#sign-in");
    await form.events.submit({ currentTarget: form, preventDefault() {} });
  }
  await login();
  assert.equal(saved, "first");
  assert.equal(select(".workspace").scrolled, true);
  assert.equal(select("#open-add").hidden, true);
  assert.equal(select("#position").textContent, "1 OF 3 MATCHES");
  select("#next").events.click();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(saved, "second");
  await login();
  assert.equal(select("#position").textContent, "2 OF 3 MATCHES");
  select("#status-filter").value = "pilot";
  select("#status-filter").events.change();
  assert.equal(vm.runInContext("state.visible[0].slug", browser), "pilot");
  select("#search").value = "absent";
  select("#search").events.input();
  assert.equal(vm.runInContext("state.visible.length", browser), 0);
  vm.runInContext(`drawProfile({type: "MultiLineString", coordinates: [
    [[1,2,100],[2,3,110]], [[3,4,130],[4,5,140]]
  ]})`, browser);
  assert.deepEqual(paths, ["start", "line", "start", "line"]);
});
