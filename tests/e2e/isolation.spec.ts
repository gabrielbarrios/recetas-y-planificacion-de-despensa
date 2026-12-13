import {
  apiCreateStore,
  apiUser,
  expect,
  expectInApp,
  localDatabases,
  localRows,
  signIn,
  signOut,
  test,
} from './support/app';

test.describe('two accounts on the same browser profile', () => {
  test('each account only ever sees its own local data', async ({ page }) => {
    const ana = await apiUser('ana');
    const beto = await apiUser('beto');
    const anaStore = await apiCreateStore(ana, 'Tienda de Ana');
    const betoStore = await apiCreateStore(beto, 'Tienda de Beto');

    await signIn(page, ana);
    await expectInApp(page);
    expect(await localDatabases(page)).toEqual([`despensa-${ana.id}`]);
    expect((await localRows(page, `despensa-${ana.id}`, 'stores')).map((row) => row.uid)).toEqual([
      anaStore,
    ]);
    await signOut(page);
    expect(await localDatabases(page)).toEqual([]);

    await signIn(page, beto);
    await expectInApp(page);
    expect(await localDatabases(page)).toEqual([`despensa-${beto.id}`]);
    const betoRows = await localRows(page, `despensa-${beto.id}`, 'stores');
    expect(betoRows.map((row) => row.uid)).toEqual([betoStore]);
    expect(JSON.stringify(betoRows)).not.toContain('Tienda de Ana');
    await page
      .getByRole('navigation', { name: 'Principal' })
      .getByRole('link', { name: 'Cuenta' })
      .click();
    await expect(page.getByText(beto.username, { exact: true })).toBeVisible();
    await expect(page.getByText(ana.username, { exact: true })).toHaveCount(0);
    // Nothing of the first account is left in web storage either.
    const storage = await page.evaluate(() =>
      JSON.stringify({ ...localStorage, ...sessionStorage }),
    );
    expect(storage).not.toContain(ana.username);
    expect(storage).not.toContain(ana.email);

    await page.goto('/');
    await expectInApp(page);
    await signOut(page);
    await signIn(page, ana);
    await expectInApp(page);
    expect(await localDatabases(page)).toEqual([`despensa-${ana.id}`]);
    expect((await localRows(page, `despensa-${ana.id}`, 'stores')).map((row) => row.uid)).toEqual([
      anaStore,
    ]);
  });

  test('a second tab signed in as someone else does not mix accounts', async ({
    page,
    context,
  }) => {
    const ana = await apiUser('ana2');
    const beto = await apiUser('beto2');
    await signIn(page, ana);
    await expectInApp(page);
    await signOut(page);
    const second = await context.newPage();
    await signIn(second, beto);
    await expectInApp(second);
    // The first tab was on the login screen: it must follow the new session, as the same account.
    await page.goto('/cuenta/');
    await expectInApp(page, 'Cuenta');
    await expect(page.getByText(beto.username, { exact: true })).toBeVisible();
    expect(await localDatabases(page)).toEqual([`despensa-${beto.id}`]);
  });
});
