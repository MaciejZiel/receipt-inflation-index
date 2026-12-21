# Odświeżenie 2026-12: audyt

Gałąź `refresh/2026-12`, tylko lokalnie. Stan wyjściowy: `main` @ 1375385.

## Testy i lint

- `uv run pytest -q`: 65 przypadków zielonych. To 32 funkcje testowe; reszta to przypadki
  z `@pytest.mark.parametrize`. Liczba „65 testów” w README jest więc prawdziwa, tylko bez
  wyjaśnienia, skąd się bierze (stąd uwaga w triażu).
- Projekt nie miał konfiguracji Ruff. Z globalną konfiguracją z laptopa wychodziło 29 uwag,
  głównie stylistycznych (C408). Przy zestawie E, F, W, I, UP, B i 120 kolumnach: nieużywany
  import i zmienna, f-string bez pól, nieposortowane importy, kilka nieużywanych zmiennych pętli,
  5 zbyt długich linii. 20 z 30 plików nie przechodzi `ruff format --check`; masowego
  formatowania celowo nie robię (duży diff bez wartości dla czytelnika).

## README a rzeczywistość

| Twierdzenie | Stan |
|---|---|
| 65 testów pytest | prawda (32 funkcje, parametryzacja) |
| 32 produkty w katalogu | prawda (`data/catalog.yaml`) |
| Komendy quick start | `uv sync`, `pytest`, `streamlit run` działają; OCR wymaga `fetch_tessdata.sh` |
| Demo PWA | link do GitHub Pages usunięty 2026-10-10 (decyzja: „public demos are on hold”); lokalnie `npm run build && npm run preview` + „Wczytaj dane demo” w aplikacji |
| Dokładność OCR | liczby z `docs/eval_results.json`, tylko syntetyczne paragony; README to uczciwie zaznacza |
| Długość | 230 linii, sporo powtórzeń z `pwa/README.md` i ze stroną „Method” w aplikacji |

## Znalezione błędy (backend)

Każdy potwierdzony testem, który przed poprawką nie przechodzi.

1. **Gramatura „GR” i „DAG” nie jest rozpoznawana.** `parse_size("CHLEB 500GR")` i
   `parse_size("SZYNKA 25DAG")` zwracają `None`, więc cena za kg liczy się z domyślnej wielkości
   z katalogu. Dla szynki 25 dag (domyślnie 0,1 kg) cena za kg wychodzi 2,5 raza za wysoka.
2. **Towar ważony z całkowitą liczbą kilogramów wypada z indeksu.** `JABLKA LUZ 2,000 x4,99`
   daje ilość 2.0, `is_weighed` uznaje ją za sztuki, a produkt „na wagę” bez domyślnej wielkości
   (jabłka, banany, mięso) dostaje `base_qty = None`.
3. **Suma paragonu z separatorem tysięcy** (`SUMA PLN 1 049,00`) nie jest czytana, więc
   brakuje kontroli sumy przy dużych zakupach.
4. **Indeks łańcuchowy przyjmuje cenę 0.** Pozycja całkowicie opłacona rabatem („gratis”) daje
   miesięczną cenę 0, wskaźnik cenowy 0 i spadek indeksu o cały udział wagi produktu.
   Cena ≤ 0 nie jest obserwacją ceny, więc taki miesiąc trzeba traktować jak brak notowania.

Poprawki 1–4 są też w porcie TypeScript (`pwa/src/core/`, testy w `pwa/tests/core.test.ts`).
Fixtury parytetu nie wymagały regeneracji: żaden z ich przypadków nie trafiał w te błędy.
Przy okazji `parse_jsonstat` sprawdza teraz `size` z odpowiedzi Eurostatu (wcześniej czytane i
ignorowane), bo niezgodność przesunęłaby po cichu wszystkie wartości.

## Front (Streamlit)

- Emoji jako ikony stron i banera (🧾 📷 🛒 📈 ℹ️ 🧪).
- Rząd czterech kafli `st.metric` na stronie indeksu: liczby bez okresu i źródła obok.
- Brak motywu: domyślny czerwony akcent Streamlit, wykresy w innej palecie niż UI.
- `use_container_width` jest przestarzałe w Streamlit 1.65 (ostrzeżenia w logu).

## Wynik

- pytest: 79 testów (43 funkcje), Vitest: 74 testy (7 plików), Ruff czysty z konfiguracją w
  `pyproject.toml`.
- `scripts/evaluate.py --stress 15` po zmianach daje identyczne `docs/eval_results.json`.
- Streamlit: motyw (`.streamlit/config.toml`), ikony Material zamiast emoji, zdania z okresem
  zamiast czterech kafli, błąd ekstraktora przy panelu przeglądu, nowe zrzuty w `docs/screenshots/`.
- PWA: zbudowana i uruchomiona lokalnie (`npm run preview`), dane demo wczytują się, brak błędów
  w konsoli i zapytań poza aplikację. Wygląd PWA zostawiony; zmieniona tylko animacja toastu.
- README: 121 linii zamiast 230, poprawne liczby testów, lokalne demo PWA.

## Do decyzji Maćka

- Publiczne demo PWA (GitHub Pages) zostało wyłączone świadomie. Nie przywracam go; lokalne demo
  działa i jest opisane w README.
- Kafle z liczbami na ekranie „Inflacja” w PWA mają okres pod każdą liczbą, więc je zostawiłem.
  Jeśli mają zniknąć jak w Streamlit, to osobna zmiana z nowymi zrzutami w `pwa/docs/`.
- `ruff format` przeformatowałby 20 plików; nie robię tego bez zgody.

## Po przeglądzie kodu (`/code-review high`)

Dwie uwagi, obie trafne i poprawione:

1. „2,000” jako waga wymaga teraz dowodu: `kg` po ilości albo `LUZ`/`WAGA` w nazwie. Niektóre kasy
   drukują liczbę sztuk jako „1,000”, a tacka filetu bez gramatury dostawałaby cenę za kg równą
   cenie opakowania.
2. W PWA flaga ginęła na ekranie przeglądu (ilość „2,000” zamieniała się w „2”). Teraz wiersz
   pokazuje „2,000” i przy zapisie taka ilość jest czytana jako waga. Sprawdzone typami i testami
   logiki; samego zapisu z ekranu przeglądu nie klikałem w przeglądarce.
