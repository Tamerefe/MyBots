import speech_recognition as sr
import keyboard
from colorama import Fore, Style

MAX_RECORD_SECONDS = 60   # SPACE'e basilmazsa kayit en fazla bu kadar surer
MIN_RECORD_SECONDS = 0.5  # Bundan kisa kayitlar tanimaya gonderilmez


def wait_for_enter():
    """Bu pencerede ENTER'a basilmasini bekler.

    keyboard.wait() butun sistemi dinliyordu: baska bir programda ENTER'a
    basmak da mikrofonu aciyordu. input() yalnizca bu terminali okur.
    """
    try:
        import msvcrt
        while msvcrt.kbhit():  # Kayit sirasinda basilan SPACE vb. tuslari at
            msvcrt.getwch()
    except ImportError:
        pass  # Windows disinda gerekmez
    input("Press ENTER to start speaking...")


def record_until_space():
    """ENTER'dan sonra mikrofonu SPACE'e basilana kadar kaydeder.

    recognizer.listen() kaydi sessizlik algilaninca kendisi bitiriyordu;
    SPACE beklemesi kayit bittikten sonra geldigi icin hicbir seyi
    durdurmuyordu. Burada ses parca parca okunur ve her parcada SPACE'e
    basilip basilmadigina bakilir.
    """
    with sr.Microphone() as source:
        print(Fore.YELLOW + "Recording... press SPACE to stop." + Style.RESET_ALL)
        max_chunks = int(MAX_RECORD_SECONDS * source.SAMPLE_RATE / source.CHUNK)
        frames = []
        while not keyboard.is_pressed("space"):
            frames.append(source.stream.read(source.CHUNK))
            if len(frames) >= max_chunks:
                print(Fore.YELLOW + f"Stopped after {MAX_RECORD_SECONDS} seconds." + Style.RESET_ALL)
                break
        seconds = len(frames) * source.CHUNK / source.SAMPLE_RATE
        audio = sr.AudioData(b"".join(frames), source.SAMPLE_RATE, source.SAMPLE_WIDTH)
    return audio, seconds


def speech_to_text():
    recognizer = sr.Recognizer()

    while True:
        wait_for_enter()

        audio, seconds = record_until_space()
        if seconds < MIN_RECORD_SECONDS:
            print(Fore.RED + "Recording was too short, please try again." + Style.RESET_ALL)
            continue

        try:
            return recognizer.recognize_google(audio, language="en-US")
        except sr.UnknownValueError:
            print(Fore.RED + "Could not understand the audio." + Style.RESET_ALL)
        except sr.RequestError:
            print(Fore.RED + "Could not access the service." + Style.RESET_ALL)


if __name__ == "__main__":
    print(speech_to_text())
