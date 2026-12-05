// iPhone control recipes. iOS doesn't let web apps change settings or drive
// other apps, but Jarvis can run Shortcuts by name. Each recipe is a shortcut
// the user builds once in the Shortcuts app; "Add to Jarvis" then registers it
// as an automation Jarvis can run by voice.
//
// Steps use **bold** for names the user taps or types.

function onOff(shortcut, action, offWord, onWord) {
  return [
    `Open the Shortcuts app, tap **+** and name the new shortcut **${shortcut}**.`,
    "Add the action **If**. Set its input to **Shortcut Input**, the condition to **is**, and type **off**.",
    `Add **${action}**, drag it just under **If**, and set it to **${offWord}**.`,
    `Add **${action}** again, drag it under **Otherwise**, and set it to **${onWord}**.`,
  ];
}

export const IPHONE_RECIPES = [
  {
    title: "Call by name",
    say: "Call Mom",
    automation: {
      name: "Call",
      type: "shortcut",
      target: "Jarvis Call",
      description: "Call someone saved in the phone's contacts. Input: their name as saved, e.g. Mom.",
    },
    steps: [
      "Open the Shortcuts app, tap **+** and name the new shortcut **Jarvis Call**.",
      "Add the action **Find Contacts**. Tap **Add Filter**, set it to **Name** **contains**, then tap the value and pick **Shortcut Input**.",
      "Still in Find Contacts, turn on **Limit** and set it to get **1** contact.",
      "Add the action **Call**. If it doesn't fill in by itself, tap the contact field and pick **Contacts**.",
    ],
  },
  {
    title: "Text by name",
    say: "Text Sam I'm running late",
    automation: {
      name: "Text",
      type: "shortcut",
      target: "Jarvis Text",
      description:
        "Send a text message to someone saved in contacts. Input: name | message, e.g. Sam | Running ten minutes late.",
    },
    steps: [
      "Open the Shortcuts app, tap **+** and name the new shortcut **Jarvis Text**.",
      "Add **Split Text**. Set the text to **Shortcut Input**, change **New Lines** to **Custom**, and type a vertical bar: **|**",
      "Add **Get Item from List**, set it to **Last Item**. Then add **Set Variable** and name the variable **Message**.",
      "Add **Get Item from List** again, set it to **First Item**, and tap its list to pick **Split Text**.",
      "Add **Find Contacts** with the filter **Name** **contains** **Item from List**. Turn on **Limit**, 1 contact.",
      "Add **Send Message**. Set the message to the variable **Message** and the recipient to **Contacts**. Open the action's options and turn off **Show When Run** to send without a confirm screen.",
    ],
  },
  {
    title: "Do Not Disturb",
    say: "Turn on Do Not Disturb",
    test: "on",
    automation: {
      name: "Do Not Disturb",
      type: "shortcut",
      target: "Jarvis DND",
      description: "Turn Do Not Disturb on or off. Input: on or off.",
    },
    steps: onOff("Jarvis DND", "Set Focus", "turn Do Not Disturb Off", "turn Do Not Disturb On until Turned Off"),
  },
  {
    title: "Flashlight",
    say: "Flashlight on",
    test: "on",
    automation: {
      name: "Flashlight",
      type: "shortcut",
      target: "Jarvis Flashlight",
      description: "Turn the flashlight on or off. Input: on or off.",
    },
    steps: onOff("Jarvis Flashlight", "Set Flashlight", "Turn Flashlight Off", "Turn Flashlight On"),
  },
  {
    title: "Alarm",
    say: "Wake me up at 6:45",
    automation: {
      name: "Alarm",
      type: "shortcut",
      target: "Jarvis Alarm",
      description: "Set an alarm in the Clock app. Input: the time, e.g. 6:45 AM.",
    },
    steps: [
      "Open the Shortcuts app, tap **+** and name the new shortcut **Jarvis Alarm**.",
      "Add **Get Dates from Input** and set its input to **Shortcut Input**.",
      "Add **Create Alarm**, tap the time and pick **Dates**.",
    ],
  },
  {
    title: "Timer",
    say: "Set a timer for 10 minutes",
    test: "1",
    automation: {
      name: "Clock timer",
      type: "shortcut",
      target: "Jarvis Timer",
      description: "Start a timer in the Clock app. It keeps running when Jarvis is closed. Input: minutes, e.g. 10.",
    },
    steps: [
      "Open the Shortcuts app, tap **+** and name the new shortcut **Jarvis Timer**.",
      "Add **Start Timer**. Tap the number and pick **Shortcut Input**, and leave the unit as **minutes**.",
    ],
  },
  {
    title: "Reminder",
    say: "Remind me to buy milk",
    automation: {
      name: "Reminder",
      type: "shortcut",
      target: "Jarvis Reminder",
      description: "Add a reminder to the Reminders app. Input: the reminder text.",
    },
    steps: [
      "Open the Shortcuts app, tap **+** and name the new shortcut **Jarvis Reminder**.",
      "Add **Add New Reminder** and set the reminder text to **Shortcut Input**.",
    ],
  },
  {
    title: "Note",
    say: "Take a note: gate code is 4512",
    automation: {
      name: "Note",
      type: "shortcut",
      target: "Jarvis Note",
      description: "Save a note in the Notes app. Input: the note text.",
    },
    steps: [
      "Open the Shortcuts app, tap **+** and name the new shortcut **Jarvis Note**.",
      "Add **Create Note** and set its body to **Shortcut Input**.",
    ],
  },
  {
    title: "Wi-Fi",
    say: "Turn off Wi-Fi",
    test: "on",
    automation: {
      name: "Wi-Fi",
      type: "shortcut",
      target: "Jarvis Wi-Fi",
      description: "Turn Wi-Fi on or off. Input: on or off.",
    },
    steps: onOff("Jarvis Wi-Fi", "Set Wi-Fi", "Turn Wi-Fi Off", "Turn Wi-Fi On"),
  },
  {
    title: "Bluetooth",
    say: "Turn on Bluetooth",
    test: "on",
    automation: {
      name: "Bluetooth",
      type: "shortcut",
      target: "Jarvis Bluetooth",
      description: "Turn Bluetooth on or off. Input: on or off.",
    },
    steps: onOff("Jarvis Bluetooth", "Set Bluetooth", "Turn Bluetooth Off", "Turn Bluetooth On"),
  },
  {
    title: "Low Power Mode",
    say: "Low power mode on",
    test: "on",
    automation: {
      name: "Low Power Mode",
      type: "shortcut",
      target: "Jarvis Low Power",
      description: "Turn Low Power Mode on or off. Input: on or off.",
    },
    steps: onOff("Jarvis Low Power", "Set Low Power Mode", "Turn Low Power Mode Off", "Turn Low Power Mode On"),
  },
  {
    title: "Dark Mode",
    say: "Switch to dark mode",
    test: "on",
    automation: {
      name: "Dark Mode",
      type: "shortcut",
      target: "Jarvis Dark Mode",
      description: "Turn Dark Mode on or off. Input: on (dark) or off (light).",
    },
    steps: onOff("Jarvis Dark Mode", "Set Appearance", "Light", "Dark"),
  },
];

export function shortcutLink(name, input) {
  return (
    `shortcuts://run-shortcut?name=${encodeURIComponent(name)}` +
    (input ? `&input=text&text=${encodeURIComponent(input)}` : "")
  );
}
