import { browser } from 'wxt/browser';
import { defineBackground } from 'wxt/utils/define-background';

export default defineBackground(() => {
  browser.runtime.onInstalled.addListener(() => {
    // Background lifecycle setup (alarms, default state seeding, and rollups)
    // will be implemented in subsequent steps.
  });
});
