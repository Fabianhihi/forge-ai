import random

VOKABELN = {
    "Hund": "dog",
    "Katze": "cat",
    "Haus": "house",
    "Baum": "tree",
    "Wasser": "water",
    "Sonne": "sun",
}


def frage_stellen(deutsch, englisch):
    antwort = input(f"Was heißt '{deutsch}' auf Englisch? ").strip().lower()
    if antwort == englisch:
        print("Richtig!")
        return True
    print(f"Leider falsch. Richtig ist: {englisch}")
    return False


def main():
    print("Vokabeltrainer – Deutsch → Englisch")
    woerter = list(VOKABELN.items())
    random.shuffle(woerter)
    punkte = 0
    for deutsch, englisch in woerter:
        if frage_stellen(deutsch, englisch):
            punkte += 1
    print(f"Fertig! Du hast {punkte} von {len(woerter)} Punkten.")


if __name__ == "__main__":
    main()
