import random
import sys
import json
import locale
from pathlib import Path
from tkinter import ttk
from tkinter import *

# Dosya yolları script'in bulunduğu klasöre göre kuruluyor,
# böylece program hangi klasörden çalıştırılırsa çalıştırılsın açılıyor
BASE_DIR = Path(__file__).resolve().parent
ASSETS_DIR = BASE_DIR / "assets"

LANGUAGE_FILES = {
    "tr": ASSETS_DIR / "language" / "tr.json",
    "en": ASSETS_DIR / "language" / "eng.json",
}

UI_TEXT = {
    "tr": {
        "prompt": "Düğmeye bas ve kaderini öğren!",
        "button": "Düğmeye Bas ve Kaderini Öğren",
        "thinking": "Kaderine bakıyorum",
        "copy": "Kopyala",
        "copied": "Kopyalandı ✓",
        "exit": "Çıkış",
        "switch_language": "English",
        "hint": "Enter / Boşluk: fal bak   ·   Esc: çıkış",
    },
    "en": {
        "prompt": "Press the button and discover your fate!",
        "button": "Press the Button and Discover Your Fate",
        "thinking": "Reading your fate",
        "copy": "Copy",
        "copied": "Copied ✓",
        "exit": "Exit",
        "switch_language": "Türkçe",
        "hint": "Enter / Space: get fortune   ·   Esc: exit",
    },
}

# Animasyon ayarları (milisaniye)
THINKING_STEP_MS = 300     # "Bakıyorum." → ".." → "..." arası süre
THINKING_STEPS = 4         # Toplam ~1.2 sn bekleme
TYPING_TOTAL_MS = 1500     # Bir falın tamamının yazılma süresi
COPIED_FEEDBACK_MS = 1500  # "Kopyalandı" yazısının görünme süresi


def is_turkish(name):
    # "tr_TR", "tr-TR", "Turkish_Türkiye", "Turkish_Turkey" gibi değerleri tanır
    name = (name or "").lower()
    return name.startswith("tr") or name.startswith("turkish")


def windows_ui_is_turkish():
    # Windows arayüz dili; 0x1F = Türkçe (dil kodunun alt 10 biti)
    if sys.platform != "win32":
        return None
    try:
        import ctypes
        lang_id = ctypes.windll.kernel32.GetUserDefaultUILanguage()
        return (lang_id & 0x3FF) == 0x1F
    except Exception:
        return None


def detect_language():
    # 1. Komut satırından seçilebilir: python main.py --lang en
    if "--lang" in sys.argv:
        index = sys.argv.index("--lang")
        if index + 1 < len(sys.argv) and sys.argv[index + 1] in LANGUAGE_FILES:
            return sys.argv[index + 1]

    # 2. Windows'ta arayüz dili
    windows_turkish = windows_ui_is_turkish()
    if windows_turkish is not None:
        return "tr" if windows_turkish else "en"

    # 3. Sistem locale ayarı (Linux/macOS: "tr_TR", Windows: "Turkish_Türkiye")
    current_locale = locale.getlocale()[0]
    if not current_locale:
        try:
            locale.setlocale(locale.LC_CTYPE, "")
            current_locale = locale.getlocale()[0]
        except locale.Error:
            current_locale = None
    return "tr" if is_turkish(current_locale) else "en"


def load_fortunes(language):
    with open(LANGUAGE_FILES[language], "r", encoding="utf-8") as file:
        return json.load(file)["fortunes"]


class FortuneDeck:
    """Falları deste gibi karıştırıp sırayla verir.

    Deste bitmeden aynı fal tekrar gelmez; bitince yeniden karıştırılır
    ve yeni destenin ilk falı bir önceki falla aynı olmaz.
    """

    def __init__(self, fortunes):
        self.fortunes = list(fortunes)
        self.cards = []
        self.last = None

    def draw(self):
        if not self.cards:
            self.cards = self.fortunes[:]
            random.shuffle(self.cards)
            # Yeni destenin ilk kartı son gösterilenle aynıysa en alta al
            if len(self.cards) > 1 and self.cards[-1] == self.last:
                self.cards.insert(0, self.cards.pop())
        self.last = self.cards.pop()
        return self.last


class FortuneApp:
    def __init__(self, window, language):
        self.window = window
        self.language = language
        self.deck = FortuneDeck(load_fortunes(language))
        self.current_fortune = None
        self.busy = False       # Animasyon sürerken yeni fal istenmesin
        self.animation_id = 0   # Dil değişince eski animasyonu durdurmak için
        self.copy_feedback_job = None

        self.build_ui()
        self.apply_texts()
        self.bind_shortcuts()

    @property
    def texts(self):
        return UI_TEXT[self.language]

    # ---------- Arayüz ----------

    def build_ui(self):
        window = self.window

        # Arka plan resmi ekleniyor
        self.bg = PhotoImage(file=str(ASSETS_DIR / "img" / "fortune.png"))
        Label(window, image=self.bg).place(x=0, y=0, relwidth=1, relheight=1, anchor="nw")

        # Başlık etiketi
        Label(window, text="FortuNETeller", font=("Helvetica", 28, "bold"), fg="#ffcc00", bg="#222222").pack(pady=60)

        # Buton stilleri
        style = ttk.Style()
        style.configure('TButton', font=('Helvetica', 14, 'bold'), padding=12, background="#444444", foreground="#ffcc00")
        style.map('TButton', foreground=[('active', '#ffcc00')], background=[('active', '#333333')])
        style.configure('Small.TButton', font=('Helvetica', 11, 'bold'), padding=6)

        # Dil değiştirme butonu (sağ üst köşe)
        self.language_button = ttk.Button(window, command=self.toggle_language, style='Small.TButton', cursor="hand2")
        self.language_button.place(relx=0.98, rely=0.03, anchor="ne")

        # Çerçeve (Frame) oluşturuluyor
        frame = Frame(window, bg="#222222")
        frame.pack(pady=20)

        # Fal metni etiketi; sabit boyutlu ki yazı belirirken kutu zıplamasın
        self.fortune_label = Label(
            frame,
            font=("Arial", 16, "bold"),
            width=50,
            height=5,
            wraplength=600,
            bg="#ffffff",
            fg="#222222",
            padx=20,
            pady=20,
            borderwidth=3,
            relief="solid"
        )
        self.fortune_label.grid(row=0, column=0, columnspan=3, pady=10, padx=10)

        # Fal butonu
        self.fortune_button = ttk.Button(frame, command=self.tell_fortune, style='TButton', cursor="hand2")
        self.fortune_button.grid(row=1, column=0, padx=10, pady=20, sticky="ew")

        # Kopyala butonu (ilk fal gelene kadar pasif)
        self.copy_button = ttk.Button(frame, command=self.copy_fortune, style='TButton', cursor="hand2", state="disabled")
        self.copy_button.grid(row=1, column=1, padx=10, pady=20, sticky="ew")

        # Çıkış butonu
        self.exit_button = ttk.Button(frame, command=self.window.quit, style='TButton', cursor="hand2")
        self.exit_button.grid(row=1, column=2, padx=10, pady=20, sticky="ew")

        # Kısayol ipucu
        self.hint_label = Label(frame, font=("Arial", 10), fg="#bbbbbb", bg="#222222")
        self.hint_label.grid(row=2, column=0, columnspan=3, pady=(0, 10))

    def apply_texts(self):
        texts = self.texts
        self.fortune_button.config(text=texts["button"])
        self.copy_button.config(text=texts["copy"])
        self.exit_button.config(text=texts["exit"])
        self.language_button.config(text=texts["switch_language"])
        self.hint_label.config(text=texts["hint"])
        self.fortune_label.config(text=texts["prompt"])

    def bind_shortcuts(self):
        self.window.bind("<Return>", lambda event: self.tell_fortune())
        self.window.bind("<space>", self.on_space)
        self.window.bind("<Escape>", lambda event: self.window.quit())

    def on_space(self, event):
        # Odaktaki buton Boşluk'u zaten kendisi işler (ör. dil butonu);
        # kısayol yalnızca odak bir butonda değilken fal baksın
        if isinstance(event.widget, ttk.Button):
            return
        self.tell_fortune()

    # ---------- Fal ----------

    def tell_fortune(self):
        if self.busy:
            return
        self.busy = True
        self.fortune_button.state(["disabled"])
        self.copy_button.state(["disabled"])
        self.animation_id += 1
        self.show_thinking(self.animation_id, step=0)

    def show_thinking(self, animation_id, step):
        if animation_id != self.animation_id:
            return
        if step < THINKING_STEPS:
            dots = "." * (step % 3 + 1)
            self.fortune_label.config(text=f"✦ {self.texts['thinking']}{dots} ✦")
            self.window.after(THINKING_STEP_MS, self.show_thinking, animation_id, step + 1)
        else:
            fortune = self.deck.draw()
            delay = max(8, min(40, TYPING_TOTAL_MS // max(1, len(fortune))))
            self.type_fortune(animation_id, fortune, 0, delay)

    def type_fortune(self, animation_id, fortune, shown, delay):
        if animation_id != self.animation_id:
            return
        shown += 1
        self.fortune_label.config(text=fortune[:shown])
        if shown < len(fortune):
            self.window.after(delay, self.type_fortune, animation_id, fortune, shown, delay)
        else:
            self.current_fortune = fortune
            self.finish_animation()

    def finish_animation(self):
        self.busy = False
        self.fortune_button.state(["!disabled"])
        if self.current_fortune:
            self.copy_button.state(["!disabled"])

    # ---------- Kopyala ----------

    def copy_fortune(self):
        if not self.current_fortune or self.busy:
            return
        self.window.clipboard_clear()
        self.window.clipboard_append(self.current_fortune)
        self.window.update()  # Pencere kapansa da pano içeriği kalsın

        self.copy_button.config(text=self.texts["copied"])
        if self.copy_feedback_job:
            self.window.after_cancel(self.copy_feedback_job)
        self.copy_feedback_job = self.window.after(COPIED_FEEDBACK_MS, self.reset_copy_text)

    def reset_copy_text(self):
        self.copy_feedback_job = None
        self.copy_button.config(text=self.texts["copy"])

    # ---------- Dil ----------

    def toggle_language(self):
        self.language = "en" if self.language == "tr" else "tr"
        self.deck = FortuneDeck(load_fortunes(self.language))

        # Süren animasyonu durdur, ekranı yeni dilde baştan başlat
        self.animation_id += 1
        self.current_fortune = None
        self.busy = False
        if self.copy_feedback_job:
            self.window.after_cancel(self.copy_feedback_job)
            self.copy_feedback_job = None
        self.fortune_button.state(["!disabled"])
        self.copy_button.state(["disabled"])
        self.apply_texts()


def main():
    window = Tk()
    window.geometry("1280x720")
    window.title("FortuNETeller")
    FortuneApp(window, detect_language())
    window.mainloop()


if __name__ == "__main__":
    main()
