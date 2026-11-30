import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';

/// SpinSense dark interface palette tokens shared with the Next.js web dashboard.
class SpinSenseColors {
  const SpinSenseColors._();

  static const Color canvas = Color(0xFF121318);
  static const Color surface = Color(0xFF181A20);
  static const Color raised = Color(0xFF22252E);

  static const Color navy = Color(0xFFAA2A46);
  static const Color navyHover = Color(0xFFBF3452);
  static const Color navySelected = Color(0xFF8C2038);

  static const Color ink = Color(0xFFFFFFFF);
  static const Color muted = Color(0xFFFFFFFF);
  static const Color faint = Color(0xFFFFFFFF);

  static const Color line = Color(0xFF2A2E39);
  static const Color rule = Color(0xFF222630);
  static const Color control = Color(0xFF8B90A0);

  static const Color accent = Color(0xFFD62D4C);
  static const Color accentHover = Color(0xFFE24663);
  static const Color positive = Color(0xFF68C9A3);
  static const Color idle = Color(0xFF9EA7B8);
  static const Color warning = Color(0xFFE2B763);
  static const Color negative = Color(0xFFFF8A80);
}

/// Concentric border-radius tokens matching the web dashboard (`rounded-xl` / `rounded-lg` / `rounded-full`).
class SpinSenseRadii {
  const SpinSenseRadii._();

  static const double card = 12.0;
  static const double well = 8.0;
  static const double sheetTop = 16.0;
  static const double pill = 999.0;

  static const BorderRadius cardBorder = BorderRadius.all(Radius.circular(card));
  static const BorderRadius wellBorder = BorderRadius.all(Radius.circular(well));
  static const BorderRadius pillBorder = BorderRadius.all(Radius.circular(pill));
}

class SpinSenseTheme {
  const SpinSenseTheme._();

  static ThemeData get darkTheme {
    final baseText = ThemeData(brightness: Brightness.dark).textTheme;
    final manrope = GoogleFonts.manropeTextTheme(baseText).apply(
      bodyColor: SpinSenseColors.ink,
      displayColor: SpinSenseColors.ink,
    );

    const colorScheme = ColorScheme(
      brightness: Brightness.dark,
      primary: SpinSenseColors.navy,
      onPrimary: SpinSenseColors.ink,
      secondary: SpinSenseColors.raised,
      onSecondary: SpinSenseColors.ink,
      error: SpinSenseColors.negative,
      onError: SpinSenseColors.canvas,
      surface: SpinSenseColors.surface,
      onSurface: SpinSenseColors.ink,
      outline: SpinSenseColors.control,
      outlineVariant: SpinSenseColors.line,
    );

    const buttonShape = StadiumBorder();

    return ThemeData(
      useMaterial3: true,
      brightness: Brightness.dark,
      colorScheme: colorScheme,
      scaffoldBackgroundColor: SpinSenseColors.canvas,
      canvasColor: SpinSenseColors.canvas,
      dividerColor: SpinSenseColors.rule,
      textTheme: manrope.copyWith(
        headlineSmall: manrope.headlineSmall?.copyWith(
          fontSize: 22,
          fontWeight: FontWeight.w700,
          color: SpinSenseColors.ink,
          letterSpacing: -0.3,
        ),
        titleLarge: manrope.titleLarge?.copyWith(
          fontSize: 18,
          fontWeight: FontWeight.w700,
          color: SpinSenseColors.ink,
        ),
        titleMedium: manrope.titleMedium?.copyWith(
          fontSize: 16,
          fontWeight: FontWeight.w600,
          color: SpinSenseColors.ink,
        ),
        bodyLarge: manrope.bodyLarge?.copyWith(
          fontSize: 15,
          fontWeight: FontWeight.w500,
          color: SpinSenseColors.ink,
        ),
        bodyMedium: manrope.bodyMedium?.copyWith(
          fontSize: 14,
          fontWeight: FontWeight.w400,
          color: SpinSenseColors.ink,
        ),
        bodySmall: manrope.bodySmall?.copyWith(
          fontSize: 12,
          fontWeight: FontWeight.w400,
          color: SpinSenseColors.muted,
        ),
      ),
      appBarTheme: AppBarTheme(
        backgroundColor: SpinSenseColors.navy,
        foregroundColor: SpinSenseColors.ink,
        elevation: 0,
        scrolledUnderElevation: 0,
        surfaceTintColor: Colors.transparent,
        shape: const Border(
          bottom: BorderSide(color: SpinSenseColors.line, width: 1),
        ),
        titleTextStyle: manrope.titleLarge?.copyWith(
          fontSize: 18,
          fontWeight: FontWeight.w700,
          color: SpinSenseColors.ink,
        ),
      ),
      cardTheme: const CardThemeData(
        color: SpinSenseColors.surface,
        elevation: 0,
        margin: EdgeInsets.zero,
        shape: RoundedRectangleBorder(
          borderRadius: SpinSenseRadii.cardBorder,
          side: BorderSide(color: SpinSenseColors.line, width: 1),
        ),
      ),
      elevatedButtonTheme: ElevatedButtonThemeData(
        style: ElevatedButton.styleFrom(
          minimumSize: const Size(48, 44),
          padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 10),
          backgroundColor: SpinSenseColors.navy,
          foregroundColor: SpinSenseColors.ink,
          disabledBackgroundColor: SpinSenseColors.raised,
          disabledForegroundColor: SpinSenseColors.muted,
          shape: buttonShape,
          textStyle: const TextStyle(fontSize: 14, fontWeight: FontWeight.w600),
          elevation: 0,
        ),
      ),
      filledButtonTheme: FilledButtonThemeData(
        style: FilledButton.styleFrom(
          minimumSize: const Size(48, 44),
          padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 10),
          backgroundColor: SpinSenseColors.navy,
          foregroundColor: SpinSenseColors.ink,
          disabledBackgroundColor: SpinSenseColors.raised,
          disabledForegroundColor: SpinSenseColors.muted,
          shape: buttonShape,
          textStyle: const TextStyle(fontSize: 14, fontWeight: FontWeight.w600),
          elevation: 0,
        ),
      ),
      outlinedButtonTheme: OutlinedButtonThemeData(
        style: OutlinedButton.styleFrom(
          minimumSize: const Size(48, 44),
          padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 10),
          backgroundColor: SpinSenseColors.raised,
          foregroundColor: SpinSenseColors.ink,
          disabledForegroundColor: SpinSenseColors.muted,
          side: const BorderSide(color: SpinSenseColors.control, width: 1),
          shape: buttonShape,
          textStyle: const TextStyle(fontSize: 14, fontWeight: FontWeight.w500),
        ),
      ),
      textButtonTheme: TextButtonThemeData(
        style: TextButton.styleFrom(
          minimumSize: const Size(48, 44),
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
          foregroundColor: SpinSenseColors.ink,
          shape: buttonShape,
        ),
      ),
      iconButtonTheme: IconButtonThemeData(
        style: IconButton.styleFrom(
          minimumSize: const Size(48, 48),
          foregroundColor: SpinSenseColors.ink,
        ),
      ),
      inputDecorationTheme: const InputDecorationTheme(
        filled: true,
        fillColor: SpinSenseColors.canvas,
        contentPadding: EdgeInsets.symmetric(horizontal: 14, vertical: 12),
        hintStyle: TextStyle(color: SpinSenseColors.faint, fontSize: 14),
        labelStyle: TextStyle(color: SpinSenseColors.muted, fontSize: 14),
        border: OutlineInputBorder(
          borderRadius: SpinSenseRadii.cardBorder,
          borderSide: BorderSide(color: SpinSenseColors.control),
        ),
        enabledBorder: OutlineInputBorder(
          borderRadius: SpinSenseRadii.cardBorder,
          borderSide: BorderSide(color: SpinSenseColors.control),
        ),
        focusedBorder: OutlineInputBorder(
          borderRadius: SpinSenseRadii.cardBorder,
          borderSide: BorderSide(color: SpinSenseColors.accent, width: 2),
        ),
        errorBorder: OutlineInputBorder(
          borderRadius: SpinSenseRadii.cardBorder,
          borderSide: BorderSide(color: SpinSenseColors.negative),
        ),
        focusedErrorBorder: OutlineInputBorder(
          borderRadius: SpinSenseRadii.cardBorder,
          borderSide: BorderSide(color: SpinSenseColors.negative, width: 2),
        ),
        errorStyle: TextStyle(color: SpinSenseColors.negative, fontSize: 12),
      ),
      bottomSheetTheme: const BottomSheetThemeData(
        backgroundColor: SpinSenseColors.surface,
        surfaceTintColor: Colors.transparent,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.vertical(
            top: Radius.circular(SpinSenseRadii.sheetTop),
          ),
          side: BorderSide(color: SpinSenseColors.line, width: 1),
        ),
      ),
      dialogTheme: const DialogThemeData(
        backgroundColor: SpinSenseColors.surface,
        surfaceTintColor: Colors.transparent,
        shape: RoundedRectangleBorder(
          borderRadius: SpinSenseRadii.cardBorder,
          side: BorderSide(color: SpinSenseColors.line, width: 1),
        ),
      ),
      dividerTheme: const DividerThemeData(
        color: SpinSenseColors.rule,
        thickness: 1,
        space: 1,
      ),
    );
  }
}
