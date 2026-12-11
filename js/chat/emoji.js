// v1.12 Messages: the quick reactions and the ＋ emoji picker.
export const QUICK = ['❤️', '👍', '😂', '😮', '😢', '😡', '🙏'];

export const EMOJI = [
  ['Smileys', '😀 😃 😄 😁 😆 😅 🤣 😂 🙂 🙃 😉 😊 😇 🥰 😍 🤩 😘 😗 😚 😋 😛 😜 🤪 😝 🤑 🤗 🤭 🤫 🤔 🤐 🤨 😐 😑 😶 😏 😒 🙄 😬 😌 😔 😪 😴 😷 🤒 🤕 🥵 🥶 😵 🤯 🤠 🥳 😎 🤓 🧐 😕 😟 🙁 😮 😯 😲 😳 🥺 😦 😧 😨 😰 😥 😢 😭 😱 😖 😣 😞 😓 😩 😫 🥱 😤 😡 😠 🤬'],
  ['Gestures', '👍 👎 👌 🤌 ✌️ 🤞 🤟 🤘 🤙 👈 👉 👆 👇 ☝️ ✋ 🤚 🖐️ 🖖 👋 👏 🙌 👐 🤲 🤝 🙏 ✍️ 💪 🫡 🫶'],
  ['Hearts', '❤️ 🧡 💛 💚 💙 💜 🖤 🤍 🤎 💔 ❣️ 💕 💞 💓 💗 💖 💘 💝'],
  ['Work', '✅ ☑️ ✔️ ❌ ❗ ❓ ⚠️ 🔥 ⭐ 🌟 ✨ 💯 🎉 🎊 🏆 🥇 📦 🚚 🛒 💡 🔌 🔋 💰 💵 💶 🧾 📈 📉 📊 📋 📌 📎 🗂️ 📅 ⏰ ⏳ 📞 📱 💻 🖨️ 🔧 🔨 🛠️ 🏪 🏬'],
  ['Nature and food', '☀️ 🌙 ⛅ 🌧️ ⚡ 🌈 🌍 🌴 🌸 🌹 🍀 🍎 🍊 🍌 🍉 🍇 🥭 🍞 🍚 🍗 🍔 🍕 ☕ 🍵 🥤 🎂']
].map(([name, list]) => [name, list.split(' ')]);
