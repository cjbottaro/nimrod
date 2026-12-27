import { expect, test, type Page } from '@playwright/test';
import { demoFixture, visible } from './demo-fixture';

const frames = 'iframe.project-frame';
const active = (page: Page) => page.frameLocator(`${frames}:not([hidden])`);
const project = (page: Page, index: number) => page.locator('#open-projects .session-row').nth(index);
async function ready(page: Page) {
  // The bar can render while the guest is still booting, and the parent
  // status node does not exist until the shell module has loaded.
  await expect(page.locator('iframe.project-frame:not([hidden]):not([inert])')).toBeVisible();
  await expect(active(page).locator('#workspace-bar')).toBeVisible();
  await expect(page.locator('#project-feedback')).toBeHidden();
}
async function send(page: Page, message: string) {
  const prompt = active(page).locator(visible('prompt'));
  await page.keyboard.press('ControlOrMeta+Shift+n');
  await expect(prompt).toBeEnabled();
  await prompt.fill(message); await prompt.press('Enter');
}

test('cold switches keep the sidebar fixed and show only a delayed spinner until the guest is ready', async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  const demo = await demoFixture(page, {}, [], undefined, undefined, {
    projects: ['/alpha','/beta'], intercept(command, args) {
      if (command === 'cli_action_window_ready' && args.projectOwner === 'project-1') return held;
    },
  });
  try {
    await ready(page);
    const sidebar = page.locator('#project-sidebar');
    const before = (await sidebar.boundingBox())!;
    const pending = await project(page,1).evaluate(button => {
      if (!(button instanceof HTMLButtonElement)) throw new Error('Expected a project button');
      button.click();
      return {
        selected: button.getAttribute('aria-current'),
        inert: document.querySelector('iframe:not([hidden])')?.hasAttribute('inert'),
        loading: document.getElementById('project-feedback')?.dataset.loading,
      };
    });
    expect(pending).toEqual({ selected: 'true', inert: true, loading: 'pending' });
    const loading = page.locator('#project-feedback[data-loading=visible]');
    await expect(loading).toBeVisible();
    await expect.poll(() => demo.calls.some(c => c.command === 'cli_action_window_ready' && c.args.projectOwner === 'project-1')).toBe(true);
    await expect(page.locator('iframe.project-frame:not([hidden])')).toHaveCount(0);
    await expect(loading).toHaveText('');
    expect(await sidebar.boundingBox()).toEqual(before);
    const ring = (await loading.locator('.session-indicator').boundingBox())!;
    const viewport = page.viewportSize()!;
    expect(ring.x + ring.width / 2).toBeCloseTo((before.x + before.width + viewport.width) / 2, 0);
    expect(ring.y + ring.height / 2).toBeCloseTo(viewport.height / 2, 0);
    release();
    await ready(page);
    await expect(active(page).locator('#workspace-bar')).toContainText('beta');
    expect(await sidebar.boundingBox()).toEqual(before);
    await project(page,0).click();
    await expect(active(page).locator('#workspace-bar')).toContainText('alpha');
    await expect(page.locator('#project-feedback')).toBeHidden();
    expect(demo.errors).toEqual([]);
  } finally { release(); await demo.close(); }
});

test('failed hydration keeps a shared sidebar, Back and a fresh Retry', async ({ page }) => {
  const demo = await demoFixture(page, {}, [], undefined, undefined, {
    projects: ['/alpha','/beta'], intercept(cmd,args) {
      const change = args.change as {kind:string;id:string};
      if (cmd === 'working_set' && change.kind === 'mount' && change.id === 'project-1') throw new Error('Fixture directory unavailable');
    },
  });
  try {
    await ready(page);
    await project(page,1).click();
    await expect(page.locator('#project-feedback')).toContainText('Fixture directory unavailable');
    await page.getByRole('button',{name:'Back',exact:true}).click();
    await ready(page);
    await expect(active(page).locator('#workspace-bar')).toContainText('alpha');
    await project(page,1).click();
    await expect(active(page).locator('#workspace-bar')).toContainText('beta');
    expect(demo.calls.filter(c => c.command === 'start_pi')).toHaveLength(0);
  } finally { await demo.close(); }
});

test('a terminal launch cannot hide a close review or silently expand its scope', async ({page}) => {
  const demo = await demoFixture(page, {}, [], undefined, undefined, { projects:['/alpha'] });
  try {
    await ready(page); await send(page,'busy during review');
    await expect(active(page).locator('#sidebar-working-count')).toHaveText('1');
    await demo.closeWindow();
    await expect(page.locator('#host-dialog')).toBeVisible();
    await demo.launchProject('/beta');
    await expect(page.locator('#host-dialog')).toBeVisible();
    await page.locator('#host-dialog [value=ok]').click();
    await expect(page.locator('#project-problem')).toContainText('changed');
    await ready(page);
    await expect(active(page).locator('#workspace-bar')).toContainText('beta');
    expect(demo.calls.filter(c => (c.args.change as {kind:string})?.kind === 'finish')).toHaveLength(0);
    expect(demo.children.size).toBe(1);
  } finally { await demo.close(); }
});

test('a hidden Copilot permission is reviewed on Close even without a Working badge', async ({ page }) => {
  const demo = await demoFixture(page, {}, [], undefined, undefined, { projects: [process.cwd(), '/peer'] });
  try {
    await ready(page);
    await active(page).locator('#workspace-bar').click();
    await page.keyboard.press('ControlOrMeta+Shift+p');
    const palette = active(page).locator('#palette-input');
    await palette.fill('New session with harness'); await palette.press('Enter');
    await active(page).locator('#palette-list [data-key=copilot-sdk]').click();
    const prompt = active(page).locator(visible('prompt'));
    await expect(active(page).locator(visible('send'))).toBeEnabled();
    await prompt.fill('Offline SDK request'); await prompt.press('Enter');
    await expect(active(page).locator('.acp-permission-summary')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(active(page).locator('.session-view:not([hidden]) .notice-pending')).toContainText('Review requests');
    await project(page,1).click(); await ready(page);
    await send(page,'Fixture peer');
    const source = project(page,0);
    await expect(source.locator('[data-state=working]')).toBeHidden();
    await expect(source.locator('[data-state=unread]')).toBeVisible();
    await source.click({button:'right'});
    await page.locator('#project-menu').getByText('Close project',{exact:true}).click();
    await expect(page.locator('#host-dialog')).toContainText('1 session across 1 project');
    await page.locator('#host-dialog [value=cancel]').click();
    await source.click(); await ready(page);
    await expect(active(page).locator('.session-view:not([hidden]) .notice-pending')).toContainText('Review requests');
    expect(demo.errors).toEqual([]);
  } finally { await demo.close(); }
});

test('notification reveals the exact session without reading the parked response', async ({page}) => {
  const demo = await demoFixture(page, {}, [], undefined, undefined, { projects:['/alpha','/beta'] });
  try {
    await ready(page); await send(page,'target');
    const first = await active(page).locator('.session-view:not([hidden])').getAttribute('id');
    await send(page,'parked');
    await project(page,1).click(); await ready(page);
    await expect.poll(() => demo.calls.filter(c => c.command === 'notify_session').length,{timeout:12000}).toBe(2);
    const token = demo.calls.find(c => c.command === 'start_pi')!.args.token;
    const click = demo.calls.find(c => c.command === 'notify_session' && (c.args.target as {token:string}).token === token)!;
    await project(page,1).press('ControlOrMeta+Shift+t');
    await expect(page.locator('#command-palette')).toBeVisible();
    await demo.projectNotification(String(click.args.projectOwner),click.args.target);
    await expect(page.locator('#command-palette')).toBeHidden();
    await expect(active(page).locator('#'+first)).toBeVisible();
    await expect(active(page).locator('#sidebar-unread-count')).toHaveText('1');
    await expect(project(page,0).locator('[data-state=unread]')).toBeVisible();
    expect(demo.errors).toEqual([]);
  } finally { await demo.close(); }
});

test('Quit waits for every project save and never restores editing after authorization', async ({page}) => {
  let resume!: () => void;
  const held = new Promise<void>(resolve => { resume=resolve; });
  const demo = await demoFixture(page, {}, [], undefined, undefined, {
    projects: ['/one','/two'], intercept(cmd,args) {
      if (cmd !== 'drafts_flush') return;
      if (args.projectOwner === 'project-0') throw new Error('Fixture write failure');
      return held;
    },
  });
  try {
    await ready(page);
    await project(page,1).click(); await ready(page);
    await demo.closeWindow(true);
    await expect.poll(() => demo.calls.filter(c => c.command==='drafts_flush').length).toBe(2);
    await expect(page.locator('#host-dialog')).toBeHidden();
    resume();
    await expect(page.locator('#host-dialog')).toContainText('/one');
    await page.locator('#host-dialog [value=ok]').click();
    await expect.poll(() => demo.calls.some(c => (c.args.change as {kind:string})?.kind==='finish')).toBe(true);
    await expect(page.locator('iframe:not([hidden])')).toHaveAttribute('inert','');
  } finally { resume(); await demo.close(); }
});

test('a newer terminal launch supersedes queued shortcuts and stale replies', async ({page}) => {
  let resume!: () => void;
  const held = new Promise<void>(resolve => { resume = resolve; });
  const demo = await demoFixture(page, {}, [], undefined, undefined, {
    projects:['/alpha','/beta','/gamma'], intercept(cmd,args) {
      const change = args.change as {kind:string;id:string};
      if (cmd === 'working_set' && change.kind==='select' && change.id==='project-1') return held;
    },
  });
  try {
    await ready(page);
    await project(page,1).click(); await project(page,2).click();
    await demo.launchProject('/delta'); resume();
    await expect(active(page).locator('#workspace-bar')).toContainText('delta');
    await expect(project(page,3)).toHaveAttribute('aria-current','true');
    expect(demo.calls.filter(c => (c.args.change as {kind:string})?.kind === 'select')).toHaveLength(1);
  } finally { resume(); await demo.close(); }
});
