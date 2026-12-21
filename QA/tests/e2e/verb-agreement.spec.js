import { test, expect, nlVerbs } from './fixtures.js';

test('Число и лицо согласованы с обеими формами глагола при переключении в любую сторону', async ({ page, mockBackend }) => {
  const verb = nlVerbs.verbs[0];
  await page.route('**/Irregular_verbs_nl.json*', route => route.fulfill({
    json: { verbs: [{ ...verb, forms: { ...verb.forms, presHij: 'komt' } }] }
  }));
  await page.goto('/Irreguliere%20verba.html');

  async function check(person, number, present, past) {
    await expect(page.locator('[data-person].active')).toHaveAttribute('data-person', person);
    await expect(page.locator('[data-number].active')).toHaveAttribute('data-number', number);
    await expect(page.locator('#rows td')).toHaveText(['komen', 'приходить', present, 'gekomen', past]);
  }
  const plural = () => check('wij', 'pluralis', 'komen', 'kwamen');
  await check('ik', 'singularis', 'kom', 'kwam');
  for (const [person, present] of Object.entries({ jij: 'komt', u: 'komt', hij: 'komt', ik: 'kom' })) {
    await page.locator('[data-number=pluralis]').click();
    await plural();
    await page.locator('[data-person=' + person + ']').click();
    await check(person, 'singularis', present, 'kwam');
    await page.locator('[data-person=wij]').click();
    await plural();
    await page.locator('[data-number=pluralis]').click();
    await page.locator('[data-number=singularis]').click();
    await check(person, 'singularis', present, 'kwam');
  }
});
