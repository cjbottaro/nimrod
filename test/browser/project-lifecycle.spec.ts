import { expect, test, type Page } from '@playwright/test';
import { demoFixture, visible } from './demo-fixture';

const frames = 'iframe.project-frame';
const active = (page: Page) => page.frameLocator(`${frames}:not([hidden])`);
const project = (page: Page, index: number) => page.locator('#open-projects .session-row').nth(index);
async function ready(page: Page) {
  await expect(page.locator('#project-feedback')).toBeHidden();
  await expect(active(page).locator('#workspace-bar')).toBeVisible();
}
async function send(page: Page, message: string) {
  const prompt = active(page).locator(visible('prompt'));
  await page.keyboard.press('ControlOrMeta+Shift+n');
  await expect(prompt).toBeEnabled();
  await prompt.fill(message); await prompt.press('Enter');
}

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
    await demo.projectNotification(String(click.args.projectOwner),click.args.target);
    await expect(active(page).locator('#'+first)).toBeVisible();
    await expect(active(page).locator('#sidebar-unread-count')).toHaveText('1');
    await expect(project(page,0).locator('[data-state=unread]')).toBeVisible();
    expect(demo.errors).toEqual([]);
  } finally { await demo.close(); }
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
