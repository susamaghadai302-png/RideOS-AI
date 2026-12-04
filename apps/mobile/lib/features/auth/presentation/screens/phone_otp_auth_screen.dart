import 'dart:async';
import 'package:rideos_mobile/core/design_system/lux_components.dart' hide RoadOSButton, RoadOSCard;

import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:flutter/material.dart';
import 'package:flutter/services.dart' show SystemNavigator;
import 'package:flutter_bloc/flutter_bloc.dart';
import '../../../../core/design_system/design_tokens.dart';
import '../../../../core/design_system/roados_components.dart';
import '../../../../core/router/app_router.dart';
import '../../../../core/services/lux_haptics_audio_service.dart';
import '../../../../core/utils/platform_web_helper.dart';
import '../bloc/auth_bloc.dart';
import '../bloc/auth_event.dart';
import '../bloc/auth_state.dart';

class PhoneOtpAuthScreen extends StatefulWidget {
  const PhoneOtpAuthScreen({super.key});

  @override
  State<PhoneOtpAuthScreen> createState() => _PhoneOtpAuthScreenState();
}

class _PhoneOtpAuthScreenState extends State<PhoneOtpAuthScreen> {
  final _phoneController = TextEditingController();
  final List<TextEditingController> _otpControllers = List.generate(6, (_) => TextEditingController());
  final List<FocusNode> _otpFocusNodes = List.generate(6, (_) => FocusNode());

  bool _isOtpSent = false;
  int _resendCountdown = 30;
  Timer? _resendTimer;

  @override
  void dispose() {
    _phoneController.dispose();
    _resendTimer?.cancel();
    for (var c in _otpControllers) {
      c.dispose();
    }
    for (var f in _otpFocusNodes) {
      f.dispose();
    }
    super.dispose();
  }

  void _startResendTimer() {
    _resendCountdown = 30;
    _resendTimer?.cancel();
    _resendTimer = Timer.periodic(const Duration(seconds: 1), (timer) {
      if (!mounted) return;
      if (_resendCountdown > 0) {
        setState(() => _resendCountdown--);
      } else {
        timer.cancel();
      }
    });
  }

  void _sendOtp() {
    final normalized = _phoneController.text.replaceAll(RegExp(r'[\s\-()]'), '');
    if (normalized.length < 8) {
      showLuxSnack(context, 'Please enter a valid phone number with country code', variant: LuxSnackVariant.info);
      return;
    }

    LuxAudioHapticsService.mediumImpact();
    context.read<AuthBloc>().add(PhoneOtpRequestedEvent(phone: normalized));
  }

  void _verifyOtp() {
    final normalizedPhone = _phoneController.text.replaceAll(RegExp(r'[\s\-()]'), '');
    final enteredCode = _otpControllers.map((c) => c.text.trim()).join();
    if (enteredCode.length < 6) {
      showLuxSnack(context, 'Please enter complete 6-digit verification code', variant: LuxSnackVariant.info);
      return;
    }

    LuxAudioHapticsService.heavyImpact();
    context.read<AuthBloc>().add(
          PhoneOtpVerifySubmittedEvent(
            phone: normalizedPhone,
            otpCode: enteredCode,
          ),
        );
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: const Color(0xFF0F172A),
      appBar: AppBar(
        backgroundColor: Colors.transparent,
        elevation: 0,
        leading: IconButton(
          icon: const Icon(Icons.arrow_back_ios_new_rounded, color: RoadOSColors.platinumWhite, size: 20),
          onPressed: () {
            if (Navigator.of(context).canPop()) {
              Navigator.pop(context);
            } else if (kIsWeb) {
              Navigator.of(context).pushReplacementNamed(AppRouter.login);
            }
          },
        ),
        title: const Text(
          'PHONE OTP AUTHENTICATION',
          style: TextStyle(fontWeight: FontWeight.w900, fontSize: 14, color: RoadOSColors.hyperOrange),
        ),
      ),
      body: BlocConsumer<AuthBloc, AuthState>(
        listener: (context, state) {
          if (state is PhoneOtpSentState) {
            setState(() => _isOtpSent = true);
            _startResendTimer();
            showLuxSnack(context, 'Verification code sent to ${state.phone}', variant: LuxSnackVariant.info);
          } else if (state is AuthFailureState) {
            LuxAudioHapticsService.errorImpact();
            showLuxSnack(context, state.errorMessage, variant: LuxSnackVariant.error);
          } else if (state is AuthenticatedState) {
            LuxAudioHapticsService.successPattern();
            if (kIsWeb) {
              PlatformWebHelper.replaceUrl(AppRouter.dashboard);
              SystemNavigator.routeInformationUpdated(uri: Uri.parse(AppRouter.dashboard));
              Navigator.of(context).pushNamedAndRemoveUntil(
                AppRouter.dashboard,
                (route) => false,
              );
            } else {
              Navigator.of(context).popUntil((route) => route.isFirst);
            }
          }
        },
        builder: (context, state) {
          final isLoading = state is AuthLoadingState;
          return LuxAuroraBackground(
            child: SafeArea(
              child: Center(
                child: SingleChildScrollView(
                  padding: const EdgeInsets.all(24),
                  child: LuxResponsiveContainer(
                    child: Column(
                      mainAxisAlignment: MainAxisAlignment.center,
                      children: [
                        // Hero Phone Icon
                        Hero(
                          tag: 'phone_otp_emblem',
                          child: Container(
                            padding: const EdgeInsets.all(22),
                            decoration: BoxDecoration(
                              shape: BoxShape.circle,
                              gradient: LuxGradients.hyperOrange,
                              boxShadow: LuxShadows.glassGlow(RoadOSColors.hyperOrange),
                            ),
                            child: const Icon(Icons.phone_android_rounded, size: 52, color: Colors.white),
                          ),
                        ),
                        const SizedBox(height: 24),

                        Text(
                          _isOtpSent ? 'Enter Security Code' : 'Mobile Phone Verification',
                          style: LuxTypography.displayHeader(color: RoadOSColors.platinumWhite).copyWith(fontSize: 26),
                        ),
                        const SizedBox(height: 8),
                        Text(
                          _isOtpSent
                              ? '6-digit verification code sent to ${_phoneController.text}'
                              : 'We will send a one-time SMS passkey to verify your rider profile.',
                          textAlign: TextAlign.center,
                          style: LuxTypography.bodyMedium(color: RoadOSColors.textMuted),
                        ),
                        const SizedBox(height: 32),

                        RoadOSCard(
                          padding: const EdgeInsets.all(24),
                          child: !_isOtpSent
                              ? Column(
                                  children: [
                                    TextFormField(
                                      controller: _phoneController,
                                      keyboardType: TextInputType.phone,
                                      style: const TextStyle(color: RoadOSColors.platinumWhite, fontWeight: FontWeight.bold),
                                      decoration: buildLuxGlassInputDecoration(
                                        label: 'Mobile Phone Number (e.g. +1...)',
                                        icon: Icons.phone_outlined,
                                      ),
                                    ),
                                    const SizedBox(height: 24),
                                    RoadOSButton(
                                      label: 'SEND SMS PASSKEY',
                                      icon: Icons.send_rounded,
                                      gradient: LuxGradients.hyperOrange,
                                      isLoading: isLoading,
                                      onPressed: isLoading ? () {} : _sendOtp,
                                    ),
                                  ],
                                )
                              : Column(
                                  children: [
                                    // 6-Digit Box Row
                                    Row(
                                      mainAxisAlignment: MainAxisAlignment.spaceEvenly,
                                      children: List.generate(6, (index) {
                                        return SizedBox(
                                          width: 42,
                                          height: 54,
                                          child: TextField(
                                            controller: _otpControllers[index],
                                            focusNode: _otpFocusNodes[index],
                                            keyboardType: TextInputType.number,
                                            textAlign: TextAlign.center,
                                            maxLength: 1,
                                            style: const TextStyle(
                                              color: RoadOSColors.hyperOrange,
                                              fontSize: 22,
                                              fontWeight: FontWeight.w900,
                                            ),
                                            decoration: InputDecoration(
                                              counterText: '',
                                              filled: true,
                                              fillColor: Colors.black45,
                                              border: OutlineInputBorder(
                                                borderRadius: BorderRadius.circular(12),
                                                borderSide: const BorderSide(color: Color(0xFF334155)),
                                              ),
                                              focusedBorder: OutlineInputBorder(
                                                borderRadius: BorderRadius.circular(12),
                                                borderSide: const BorderSide(color: RoadOSColors.hyperOrange, width: 2),
                                              ),
                                            ),
                                            onChanged: (val) {
                                              if (val.isNotEmpty && index < 5) {
                                                _otpFocusNodes[index + 1].requestFocus();
                                              } else if (val.isEmpty && index > 0) {
                                                _otpFocusNodes[index - 1].requestFocus();
                                              }
                                            },
                                          ),
                                        );
                                      }),
                                    ),
                                    const SizedBox(height: 24),

                                    RoadOSButton(
                                      label: 'VERIFY & SIGN IN',
                                      icon: Icons.check_circle_outline_rounded,
                                      gradient: LuxGradients.hyperOrange,
                                      isLoading: isLoading,
                                      onPressed: isLoading ? () {} : _verifyOtp,
                                    ),
                                    const SizedBox(height: 16),

                                    // Resend Timer Row
                                    Row(
                                      mainAxisAlignment: MainAxisAlignment.center,
                                      children: [
                                        const Text('Resend code in: ', style: TextStyle(color: RoadOSColors.textMuted, fontSize: 12)),
                                        Text(
                                          _resendCountdown > 0 ? '${_resendCountdown}s' : 'Available Now',
                                          style: TextStyle(
                                            color: _resendCountdown > 0 ? RoadOSColors.cyberCyan : RoadOSColors.apexEmerald,
                                            fontWeight: FontWeight.bold,
                                            fontSize: 12,
                                          ),
                                        ),
                                        if (_resendCountdown == 0) ...[
                                          const SizedBox(width: 8),
                                          GestureDetector(
                                            onTap: isLoading ? null : _sendOtp,
                                            child: const Text('RESEND SMS', style: TextStyle(color: RoadOSColors.hyperOrange, fontWeight: FontWeight.bold, fontSize: 12)),
                                          ),
                                        ],
                                      ],
                                    ),
                                  ],
                                ),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            ),
          );
        },
      ),
    );
  }
}
