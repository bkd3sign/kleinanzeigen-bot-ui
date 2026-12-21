// Files outside src/components/ui that may build a window, portal, form control, button or table themselves.
// eslint.config.mjs turns every other occurrence into an error; src/__tests__/ui-guards.test.ts fails on an entry whose
// file no longer contains the construct (stale) or lacks a reason. A new window, field or button belongs in
// src/components/ui (docs/design-system.md), not in this list.
//
// kinds: dialog (role="dialog", aria-modal), portal (createPortal), field (<input>, <select>, <textarea>),
//        button (<button>), table (<table>)

/** The construct each kind forbids, as source text (stale check of the test) and as ESLint selectors. */
export const KINDS = {
  dialog: {
    message: 'Windows are the shared <Modal> (src/components/ui): it brings the focus trap, Escape, scroll lock, exit and the header.',
    selectors: [
      "JSXAttribute[name.name='role'][value.value='dialog']",
      "JSXAttribute[name.name='aria-modal']",
      "Property[key.name='role'][value.value='dialog']",
      "Property[key.value='aria-modal']",
    ],
    source: /role[=:]\s*["']dialog["']|aria-modal/,
  },
  portal: {
    message: 'A floating layer outside src/components/ui is a rebuilt Modal, popover or menu: use <Modal>, <DropdownMenu> or <ImagePreview>.',
    selectors: ["ImportSpecifier[imported.name='createPortal']"],
    source: /createPortal/,
  },
  field: {
    message: 'Form controls are <Input>, <Select>, <Textarea>, <Checkbox>, <Toggle> or <ComboSelect> (src/components/ui).',
    selectors: ["JSXOpeningElement[name.name=/^(input|select|textarea)$/]"],
    source: /<(input|select|textarea)\b/,
  },
  button: {
    message: 'Buttons are <Button>, <LinkButton>, <Chip>, <SegmentButton> or <DropdownMenu> items (src/components/ui).',
    selectors: ["JSXOpeningElement[name.name='button']"],
    source: /<button\b/,
  },
  table: {
    message: 'Tables are <DataTable> (src/components/ui).',
    selectors: ["JSXOpeningElement[name.name='table']"],
    source: /<table\b/,
  },
};

export const UI_ALLOW = [
  // --- dialog
  { file: 'src/components/ads/AdFilterPopover.tsx', kinds: ['dialog', 'portal'], reason: 'Popover anchored to its trigger (filter sheet on phones): not a centered window, own placement and dismissal.' },
  { file: 'src/components/layout/ProfileMenu.tsx', kinds: ['dialog'], reason: 'Mobile navigation drawer that slides in from the screen edge: a menu, not a dialog window.' },
  // --- portal
  { file: 'src/components/ads/AdBulkActions.tsx', kinds: ['portal'], reason: 'Selection dock floating over the page (same family as ActionDock), not a window.' },
  { file: 'src/components/ads/AdForm/InfoTip.tsx', kinds: ['portal'], reason: 'Tooltip bubble positioned at its trigger.' },
  { file: 'src/components/layout/Header.tsx', kinds: ['portal'], reason: 'Blur strip and backdrop of the header drawer, painted on the body so they cover the page.' },
  // --- field: hidden file inputs and composers with their own chrome
  { file: 'src/app/(auth)/register/page.tsx', kinds: ['field'], reason: 'type="hidden" carrier of the invite token.' },
  { file: 'src/app/offline-draft/page.tsx', kinds: ['field'], reason: 'Hidden file input behind a Button.' },
  { file: 'src/components/ads/CameraModal/CameraModal.tsx', kinds: ['field'], reason: 'Hidden file input with capture="environment" (camera fallback).' },
  { file: 'src/components/ads/ImageGallery/ImageGallery.tsx', kinds: ['field'], reason: 'Two hidden file inputs behind the gallery tiles.' },
  { file: 'src/components/ads/AiGenerator/AiGenerator.tsx', kinds: ['field'], reason: 'Hidden file input and the auto-growing prompt composer (paste of photos, own send row).' },
  { file: 'src/components/ads/QuickAiCreate.tsx', kinds: ['field'], reason: 'Hidden file input and the one-line prompt composer inside the pill with its send button.' },
  { file: 'src/components/messages/ChatView.tsx', kinds: ['field'], reason: 'Auto-growing chat composer and the editable reply draft inside the chat bubble.' },
  { file: 'src/components/bot/MfaCodeInput.tsx', kinds: ['field'], reason: 'One-time code field: numeric keypad, 8 digits, mono look, submit on completion.' },
  { file: 'src/components/shared/CarrierCard.tsx', kinds: ['field'], reason: 'Selectable carrier card: the visually hidden checkbox is the card itself (still to be moved onto ChoiceList).' },
  // --- button
  { file: 'src/components/dashboard/widgets/stats-table/StatsSection.tsx', kinds: ['button'], reason: 'Whole table row as the expand button.' },
  { file: 'src/components/dashboard/widgets/week-plan/WeekPlan.tsx', kinds: ['button'], reason: 'A calendar day cell is the button.' },
  { file: 'src/components/dashboard/widgets/weekday-activity/WeekdayActivity.tsx', kinds: ['button'], reason: 'Heat-map cells and day picks are the buttons.' },
];
