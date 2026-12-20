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
        "exit": "Çıkış",
    },
    "en": {
        "prompt": "Press the button and discover your fate!",
        "button": "Press the Button and Discover Your Fate",
        "exit": "Exit",
    },
}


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


def main():
    language = detect_language()
    texts = UI_TEXT[language]
    fortune_list = load_fortunes(language)

    # Ana pencere oluşturuluyor
    window = Tk()
    window.geometry("1280x720")
    window.title("FortuNETeller")

    # Arka plan resmi ekleniyor
    bg = PhotoImage(file=str(ASSETS_DIR / "img" / "fortune.png"))
    background = Label(window, image=bg)
    background.image = bg  # Resmin çöp toplayıcı tarafından silinmemesi için referans tutuluyor
    background.place(x=0, y=0, relwidth=1, relheight=1, anchor="nw")

    # Başlık etiketi
    Label(window, text="FortuNETeller", font=("Helvetica", 28, "bold"), fg="#ffcc00", bg="#222222").pack(pady=60)

    # Çerçeve (Frame) oluşturuluyor
    frame = Frame(window, bg="#222222")
    frame.pack(pady=20)

    # Fal metni etiketi
    fortune_label = Label(
        frame,
        text=texts["prompt"],
        font=("Arial", 16, "bold"),
        wraplength=600,
        bg="#ffffff",
        fg="#222222",
        padx=20,
        pady=20,
        borderwidth=3,
        relief="solid"
    )
    fortune_label.grid(row=0, column=0, columnspan=2, pady=10, padx=10)

    # Fal gösteren fonksiyon
    def tell_fortune():
        fortune_label.config(text=random.choice(fortune_list))

    # Buton stilleri
    style = ttk.Style()
    style.configure('TButton', font=('Helvetica', 14, 'bold'), padding=12, background="#444444", foreground="#ffcc00")
    style.map('TButton', foreground=[('active', '#ffcc00')], background=[('active', '#333333')])

    # Fal butonu
    fortune_button = ttk.Button(frame, text=texts["button"], command=tell_fortune, style='TButton', cursor="hand2")
    fortune_button.grid(row=1, column=0, padx=20, pady=20, sticky="ew")

    # Çıkış butonu
    exit_button = ttk.Button(frame, text=texts["exit"], command=window.quit, style='TButton', cursor="hand2")
    exit_button.grid(row=1, column=1, padx=20, pady=20, sticky="ew")

    # Ana döngüyü başlat
    window.mainloop()


if __name__ == "__main__":
    main()
